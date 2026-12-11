"""
El corazón del sistema: órdenes, stock, descuentos, pagos y anulación.

Concentra la máquina de estados, la validación de existencias, el ajuste de
inventario por diferencia y el recálculo de totales. Si algo se rompe en ventas,
casi siempre es aquí. Si funciona, no lo toques sin pruebas.
"""

from datetime import date, datetime
from decimal import Decimal
from typing import Optional, List

from fastapi import HTTPException, status
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.core.clasificacion import es_categoria_bebida
from app.core.tiempo import ahora_local
from app.models.orden import Orden, DetalleOrden, EstadoOrden, MetodoPago
from app.models.inventario import MovimientoInventario
from app.models.personal import Usuario
from app.models.salon import EstadoMesa, Mesa
from app.models.pago import PagoOnline
from app.models.pago_comanda import PagoComanda, PagoComandaItem, DivisionPagoComanda
from app.repositories.orden_repository import OrdenRepository
from app.repositories.salon_repository import SalonRepository
from app.repositories.menu_repository import MenuRepository
from app.schemas.orden import OrdenCreate, DetalleOrdenCreate, VentaRetroactivaCreate
from app.services.gasto_service import GastoService
from app.services.auditoria_service import AuditoriaService
from app.services.salon_service import SalonService
from app.services.pago_comanda_service import PagoComandaService


class OrdenService:
    """Reglas de negocio de órdenes: creación, edición, descuentos, stock y estados."""

    def __init__(self, db: Session) -> None:
        self.db = db
        self.orden_repo = OrdenRepository(db)
        self.salon_repo = SalonRepository(db)
        self.menu_repo = MenuRepository(db)
        self.gasto_service = GastoService(db)

    def _validar_sin_pagos_registrados(self, orden_id: int) -> None:
        pago = self.db.execute(
            select(PagoComanda.id)
            .where(PagoComanda.orden_id == orden_id)
            .limit(1)
        ).scalar_one_or_none()
        if pago:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="No se puede modificar ni cancelar una comanda con pagos registrados.",
            )

    def _registrar_descuentos_de_detalles(
        self,
        orden_id: int,
        detalles: list[DetalleOrden],
        actor: Usuario | None,
    ) -> None:
        """Registra en auditoría los descuentos por línea aplicados en una orden."""
        if actor is None:
            return
        for detalle in detalles:
            descuento = detalle.descuento_monto or Decimal("0.00")
            if descuento <= 0:
                continue
            AuditoriaService.registrar(
                self.db,
                actor,
                "DESCUENTO_APLICADO",
                "orden",
                orden_id,
                f"Descuento de C${descuento} aplicado al platillo #{detalle.producto_id} en orden #{orden_id}",
                despues={
                    "detalle_id": detalle.id,
                    "producto_id": detalle.producto_id,
                    "cantidad": detalle.cantidad,
                    "descuento_monto": str(descuento),
                    "descuento_porcentaje": str(detalle.descuento_porcentaje or 0),
                    "motivo": detalle.motivo_descuento,
                },
            )

    # ================================================================== #
    #  Stock: validación, descuento y reversión                           #
    # ================================================================== #

    def _convertir_si_necesario(
        self,
        receta_unidad_id: int | None,
        insumo,
        cantidad: Decimal,
    ) -> Decimal:
        """Convierte la cantidad de receta a la unidad base del insumo.

        Prioridad:
        1. Si la unidad de la receta coincide con unidad_empaque del insumo → factor_empaque.
        2. Si no, cadena global de conversión entre unidades.
        """
        if receta_unidad_id is None or receta_unidad_id == insumo.unidad_medida_id:
            return cantidad
        if (insumo.unidad_empaque_id is not None
                and receta_unidad_id == insumo.unidad_empaque_id
                and insumo.factor_empaque):
            return Decimal(str(round(float(cantidad) * insumo.factor_empaque, 4)))
        from app.services.conversion_service import convertir_cantidad
        resultado = convertir_cantidad(
            self.db, float(cantidad), receta_unidad_id, insumo.unidad_medida_id
        )
        return Decimal(str(round(resultado, 4)))

    def validar_stock_suficiente(
        self,
        detalles: list[DetalleOrdenCreate],
    ) -> None:
        """Valida que haya stock suficiente para todos los ingredientes.

        Si la receta especifica una unidad diferente a la del insumo,
        convierte automáticamente antes de comparar.
        """
        for item in detalles:
            producto = self.menu_repo.obtener_menu_item_por_id(item.producto_id)
            if not producto:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail=f"El producto con ID {item.producto_id} no existe",
                )
            for receta in producto.ingredientes_receta:
                if receta.descuento_por_lote:
                    continue
                insumo = receta.insumo
                cantidad_base = Decimal(str(receta.cantidad_necesaria)) * item.cantidad
                cantidad_convertida = self._convertir_si_necesario(
                    receta.unidad_medida_id, insumo, cantidad_base
                )
                if Decimal(str(insumo.cantidad_actual)) < cantidad_convertida:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail=(
                            f"No hay suficiente '{insumo.nombre}' en "
                            f"inventario (disponible: "
                            f"{insumo.cantidad_actual}, "
                            f"requerido: {cantidad_convertida})"
                        ),
                    )

    def descontar_stock(
        self,
        detalles: list[DetalleOrdenCreate],
        contexto: str,
    ) -> None:
        """Descuenta insumos del inventario para los detalles proporcionados.

        Si la receta especifica una unidad diferente a la del insumo,
        convierte automáticamente antes de descontar.
        """
        for item in detalles:
            producto = self.menu_repo.obtener_menu_item_por_id(item.producto_id)
            if not producto:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail=f"El producto con ID {item.producto_id} no existe",
                )
            for receta in producto.ingredientes_receta:
                if receta.descuento_por_lote:
                    continue
                insumo = receta.insumo
                cantidad_base = (
                    Decimal(str(receta.cantidad_necesaria)) * item.cantidad
                )
                cantidad_convertida = self._convertir_si_necesario(
                    receta.unidad_medida_id, insumo, cantidad_base
                )
                insumo.cantidad_actual -= cantidad_convertida
                self.db.add(MovimientoInventario(
                    insumo_id=insumo.id,
                    tipo="SALIDA",
                    cantidad=cantidad_convertida,
                    motivo=contexto,
                    fecha=datetime.now(),
                ))
                costo = cantidad_convertida * Decimal(
                    str(insumo.costo_unitario)
                )
                if costo > 0:
                    self.gasto_service.registrar_gasto_automatico(
                        insumo_id=insumo.id,
                        concepto=(
                            f"Receta: {insumo.nombre} — {contexto}"
                        ),
                        monto=costo,
                    )

    def revertir_stock(self, orden: Orden) -> None:
        """Revierte el stock descontado para todos los ítems de una orden.

        Si la receta especifica una unidad diferente a la del insumo,
        convierte automáticamente al revertir.
        """
        for detalle in orden.detalles:
            producto = self.menu_repo.obtener_menu_item_por_id(
                detalle.producto_id
            )
            if not producto:
                continue
            for receta in producto.ingredientes_receta:
                if receta.descuento_por_lote:
                    continue
                insumo = receta.insumo
                cantidad_base = (
                    Decimal(str(receta.cantidad_necesaria)) * detalle.cantidad
                )
                cantidad_convertida = self._convertir_si_necesario(
                    receta.unidad_medida_id, insumo, cantidad_base
                )
                insumo.cantidad_actual += cantidad_convertida
                self.db.add(MovimientoInventario(
                    insumo_id=insumo.id,
                    tipo="ENTRADA",
                    cantidad=cantidad_convertida,
                    motivo=f"Reversión Orden #{orden.id} cancelada",
                    fecha=datetime.now(),
                ))

    # ================================================================== #
    #  DetalleOrden creation (shared helper)                               #
    # ================================================================== #

    def _procesar_detalles(
        self,
        detalles: list[DetalleOrdenCreate],
        contexto: str,
    ) -> tuple[list[DetalleOrden], Decimal, Decimal]:
        """Valida stock, descuenta inventario y crea DetalleOrden en memoria.

        Aplica el descuento en C$ del ítem (si lo trae) validando que no
        exceda el total de la línea.

        Retorna (detalles_creados, subtotal_acumulado, descuento_acumulado).
        """
        self.validar_stock_suficiente(detalles)
        self.descontar_stock(detalles, contexto)

        detalles_creados: list[DetalleOrden] = []
        subtotal_acumulado = Decimal("0.00")
        descuento_acumulado = Decimal("0.00")

        for item in detalles:
            producto = self.menu_repo.obtener_menu_item_por_id(
                item.producto_id
            )
            precio_unitario = (
                Decimal(str(item.precio_unitario))
                if item.precio_unitario is not None
                else Decimal(str(producto.precio))
            )
            base_linea = precio_unitario * item.cantidad
            subtotal_acumulado += base_linea

            descuento_monto = item.descuento_monto
            if descuento_monto is not None:
                descuento_monto = Decimal(str(descuento_monto)).quantize(Decimal("0.01"))
                if descuento_monto > base_linea:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail=(
                            f"El descuento de C${descuento_monto} excede el total "
                            f"del ítem '{producto.nombre}' (C${base_linea})."
                        ),
                    )
                if descuento_monto > 0:
                    descuento_acumulado += descuento_monto

            descuento_porcentaje = None
            if descuento_monto and base_linea > 0:
                descuento_porcentaje = (
                    descuento_monto / base_linea * Decimal("100")
                ).quantize(Decimal("0.01"))

            detalles_creados.append(DetalleOrden(
                producto_id=item.producto_id,
                cantidad=item.cantidad,
                precio_unitario=precio_unitario,
                notas=item.notas,
                descuento_monto=descuento_monto,
                descuento_porcentaje=descuento_porcentaje,
                motivo_descuento=item.motivo_descuento,
                producto=producto,
            ))

        return detalles_creados, subtotal_acumulado, descuento_acumulado

    # ================================================================== #
    #  Clasificación de líneas (bebidas no pasan por cocina)              #
    # ================================================================== #

    @staticmethod
    def _son_todas_bebidas(detalles: list[DetalleOrden]) -> bool:
        """Indica si TODAS las líneas pertenecen a una categoría de bebidas.

        Se usa para dos cosas: una comanda solo de bebidas nace ``ENTREGADA``
        (no hay nada que cocinar) y una comanda ya lista no vuelve a cocina
        cuando solo se le agregan bebidas. Con al menos un plato, manda la
        cocina.
        """
        if not detalles:
            return False
        for detalle in detalles:
            producto = getattr(detalle, "producto", None)
            categoria = getattr(producto, "categoria", None) if producto else None
            if not es_categoria_bebida(getattr(categoria, "nombre", None)):
                return False
        return True

    # ================================================================== #
    #  Mesa validation for new comandas                                   #
    # ================================================================== #

    def _mesa_para_orden(self, mesa_id: int) -> Mesa:
        """Valida que una mesa admita una nueva comanda y resuelve su principal.

        Una mesa ``OCUPADA`` puede recibir varias comandas simultáneas. Si la
        mesa pertenece a una fusión, la comanda se registra en la mesa principal
        para que todo el grupo comparta la misma cuenta.
        """
        mesa = self.salon_repo.obtener_mesa_por_id(mesa_id)
        if not mesa:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="La mesa especificada no existe",
            )

        if mesa.estado not in (EstadoMesa.LIBRE, EstadoMesa.OCUPADA):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    f"La mesa {mesa.numero} no está disponible. "
                    f"Estado actual: {mesa.estado.value}"
                ),
            )

        if mesa.grupo_fusion_id and mesa.mesa_principal_id is not None:
            principal = self.salon_repo.obtener_mesa_por_id(mesa.mesa_principal_id)
            if principal:
                return principal
        return mesa

    # ================================================================== #
    #  Crear orden (POST /)                                               #
    # ================================================================== #

    def crear_orden(
        self,
        orden_in: OrdenCreate,
        mesero_id: int,
        actor: Usuario | None = None,
    ) -> Orden:
        """Crea una comanda nueva (mesa u para llevar) validando stock y mesa.

        Varias comandas pueden coexistir en la misma mesa o fusión mientras la
        mesa esté ``LIBRE`` u ``OCUPADA``. La mesa queda ``OCUPADA`` al crear la
        primera comanda.

        Si todas las líneas son bebidas, la comanda nace ya ``ENTREGADA``: no
        hay nada que cocinar, así que entra directo a "listo para servir" y no
        aparece en la cola de cocina.

        Raises:
            HTTPException 404: si la mesa indicada no existe.
            HTTPException 400: si la mesa está reservada o en mantenimiento.
        """
        mesa = None
        mesa_id = orden_in.mesa_id
        if mesa_id:
            mesa = self._mesa_para_orden(mesa_id)
            mesa_id = mesa.id

        try:
            with self.db.begin_nested():
                detalles_creados, subtotal, descuento_total = self._procesar_detalles(
                    orden_in.detalles,
                    contexto=(
                        f"Descuento por Orden Mesa {mesa_id}"
                        if mesa_id
                        else "Descuento por Orden Para Llevar"
                    ),
                )

                orden_db = Orden(
                    mesa_id=mesa_id,
                    mesero_id=mesero_id,
                    total=max(subtotal - descuento_total, Decimal("0.00")),
                    subtotal=subtotal,
                    descuento_total=descuento_total,
                    nombre_cliente=orden_in.nombre_cliente,
                    estado=(
                        EstadoOrden.ENTREGADA
                        if self._son_todas_bebidas(detalles_creados)
                        else EstadoOrden.PENDIENTE
                    ),
                    detalles=detalles_creados,
                )
                self.orden_repo.crear_orden(orden_db)
                self.db.flush()
                self._registrar_descuentos_de_detalles(
                    orden_db.id, detalles_creados, actor
                )
                if mesa:
                    if mesa.grupo_fusion_id:
                        for miembro in self.salon_repo.obtener_mesas_por_grupo(
                            mesa.grupo_fusion_id
                        ):
                            miembro.estado = EstadoMesa.OCUPADA
                    else:
                        mesa.estado = EstadoMesa.OCUPADA

            self.db.commit()
            self.db.refresh(orden_db)
            return orden_db

        except Exception:
            self.db.rollback()
            raise

    # ================================================================== #
    #  Agregar ítems a orden existente — POST /{id}/items                  #
    # ================================================================== #

    def _agregar_items_interno(
        self,
        orden_id: int,
        nuevos_detalles: list,
        actor: Usuario | None = None,
    ) -> Orden:
        orden = self.orden_repo.obtener_por_id(orden_id)
        if not orden:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"No se encontró la orden con ID {orden_id}",
            )
        if orden.estado in (EstadoOrden.PAGADA, EstadoOrden.CANCELADA):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    f"No se pueden agregar ítems a una orden "
                    f"{orden.estado.value}"
                ),
            )
        self._validar_sin_pagos_registrados(orden_id)

        try:
            with self.db.begin_nested():
                detalles_creados, subtotal_nuevos, descuento_nuevos = self._procesar_detalles(
                    nuevos_detalles,
                    contexto=f"Agregado a Orden #{orden_id}",
                )
                orden.subtotal += subtotal_nuevos
                orden.descuento_total = (
                    (orden.descuento_total or Decimal("0.00")) + descuento_nuevos
                )
                orden.total = max(
                    orden.subtotal - (orden.descuento_total or Decimal("0.00")),
                    Decimal("0.00"),
                )

                for detalle in detalles_creados:
                    detalle.orden_id = orden_id
                    self.db.add(detalle)

                self.db.flush()
                self._registrar_descuentos_de_detalles(
                    orden_id, detalles_creados, actor
                )

                if orden.estado != EstadoOrden.PENDIENTE and not (
                    orden.estado == EstadoOrden.ENTREGADA
                    and self._son_todas_bebidas(detalles_creados)
                ):
                    orden.estado = EstadoOrden.PENDIENTE

            self.db.commit()
            self.db.refresh(orden)
            return orden

        except Exception:
            self.db.rollback()
            raise

    def agregar_items_canonico(
        self,
        orden_id: int,
        nuevos_detalles: list,
        actor: Usuario | None = None,
    ) -> Orden:
        """Alias canónico de ``_agregar_items_interno`` para agregar ítems a una orden."""
        return self._agregar_items_interno(orden_id, nuevos_detalles, actor)

    # ================================================================== #
    #  Pagar orden + liberar mesa — PUT /{id}/pagar                       #
    # ================================================================== #

    def pagar_orden(
        self,
        orden_id: int,
        metodo_pago: Optional[MetodoPago] = None,
        actor: Usuario | None = None,
    ) -> Orden:
        """Marca la orden como PAGADA y libera su mesa en una sola transacción.

        Args:
            orden_id: ID de la orden a cobrar.
            metodo_pago: Forma de pago declarada por el cajero. Si se omite
                se conserva la que ya tenía la orden.

        Raises:
            HTTPException 404: si la orden no existe.
            HTTPException 400: si ya está pagada o cancelada.
        """
        if actor is None:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Se requiere un usuario autenticado para registrar el pago.",
            )
        pagos = PagoComandaService(self.db)
        estado = pagos.estado_pagos(orden_id)
        pagos.registrar_pago(
            orden_id=orden_id,
            metodo_pago=metodo_pago or MetodoPago.EFECTIVO,
            usuario=actor,
            monto=estado["saldo_pendiente"],
        )
        return self.orden_repo.obtener_por_id(orden_id)

    # ================================================================== #
    #  Anulación / devolución de pedidos cobrados (con auditoría)         #
    # ================================================================== #

    def anular_orden(
        self,
        orden_id: int,
        motivo: str,
        actor: Usuario,
    ) -> Orden:
        """Anula una orden PAGADA de la caja abierta (devolución total).

        La orden deja de contar en ventas y cierres, pero se conserva con su
        motivo, autor y fecha para trazabilidad total.

        Raises:
            HTTPException 404: si la orden no existe.
            HTTPException 400: si no está PAGADA, ya está anulada o está archivada.
            HTTPException 400: si el motivo está vacío.
        """
        motivo = (motivo or "").strip()
        if not motivo:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="El motivo de la anulación es obligatorio.",
            )

        orden = self.orden_repo.obtener_por_id(orden_id)
        if not orden:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"No se encontró la orden con ID {orden_id}",
            )
        if orden.anulada:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="La orden ya está anulada.",
            )
        if orden.estado != EstadoOrden.PAGADA:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Solo se pueden anular órdenes pagadas.",
            )
        if orden.cierre_caja_id is not None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="No se puede anular una orden ya archivada en un cierre de caja.",
            )

        antes = {
            "id": orden.id,
            "estado": orden.estado.value,
            "total": str(orden.total),
            "subtotal": str(orden.subtotal),
            "descuento_total": str(orden.descuento_total),
            "mesa_id": orden.mesa_id,
            "mesero_id": orden.mesero_id,
            "anulada": False,
        }

        try:
            with self.db.begin_nested():
                orden.anulada = True
                orden.motivo_anulacion = motivo
                orden.anulada_por = actor.id
                orden.anulada_en = ahora_local()

                AuditoriaService.registrar(
                    self.db,
                    actor,
                    "ORDEN_ANULADA",
                    "orden",
                    orden.id,
                    f"Orden #{orden.id} anulada por C${orden.total} — motivo: {motivo}",
                    antes=antes,
                    despues={
                        "id": orden.id,
                        "total": str(orden.total),
                        "motivo": motivo,
                        "anulada": True,
                    },
                )

            self.db.commit()
            self.db.refresh(orden)
            return orden

        except Exception:
            self.db.rollback()
            raise

    def _recalcular_cierre(self, cierre, actor: Usuario, motivo: str) -> None:
        """Recalcula los totales de un cierre de caja tras borrar una orden."""
        total, cantidad = self.db.execute(
            select(
                func.coalesce(func.sum(Orden.total), 0),
                func.count(Orden.id),
            ).where(
                Orden.cierre_caja_id == cierre.id,
                Orden.estado == EstadoOrden.PAGADA,
                Orden.anulada.is_(False),
            )
        ).one()

        antes = {
            "total_ventas": str(cierre.total_ventas),
            "total_ordenes": cierre.total_ordenes,
        }
        cierre.total_ventas = Decimal(str(total)).quantize(Decimal("0.01"))
        cierre.total_ordenes = int(cantidad)

        AuditoriaService.registrar(
            self.db,
            actor,
            "CIERRE_CAJA_RECALCULADO",
            "cierre_caja",
            cierre.id,
            f"Cierre #{cierre.id} recalculado tras eliminar una orden — motivo: {motivo}",
            antes=antes,
            despues={
                "total_ventas": str(cierre.total_ventas),
                "total_ordenes": cierre.total_ordenes,
            },
        )

    def eliminar_orden(
        self,
        orden_id: int,
        motivo: str,
        actor: Usuario,
    ) -> dict:
        """Borra definitivamente una orden y sus registros dependientes.

        Devuelve el inventario de las líneas (excepto ventas retroactivas y
        órdenes ya canceladas), elimina pagos/divisiones/pagos en línea y, si la
        orden pertenecía a un cierre de caja, recalcula los totales del cierre.

        Raises:
            HTTPException 404: si la orden no existe.
            HTTPException 400: si el motivo está vacío.
        """
        motivo = (motivo or "").strip()
        if not motivo:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="El motivo de la eliminación es obligatorio.",
            )

        orden = self.orden_repo.obtener_por_id(orden_id)
        if not orden:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"No se encontró la orden con ID {orden_id}",
            )

        cierre = orden.cierre_caja
        mesa_id = orden.mesa_id
        devolver_stock = (
            not orden.es_retroactiva
            and orden.estado != EstadoOrden.CANCELADA
        )

        antes = {
            "id": orden.id,
            "estado": orden.estado.value,
            "total": str(orden.total),
            "subtotal": str(orden.subtotal),
            "descuento_total": str(orden.descuento_total),
            "mesa_id": orden.mesa_id,
            "mesero_id": orden.mesero_id,
            "anulada": orden.anulada,
            "es_retroactiva": orden.es_retroactiva,
            "cierre_caja_id": orden.cierre_caja_id,
            "detalles": [
                {
                    "detalle_id": d.id,
                    "producto_id": d.producto_id,
                    "cantidad": d.cantidad,
                    "precio_unitario": str(d.precio_unitario),
                    "descuento_monto": str(d.descuento_monto or Decimal("0.00")),
                }
                for d in orden.detalles
            ],
        }

        try:
            with self.db.begin_nested():
                if devolver_stock:
                    for detalle in orden.detalles:
                        self._revertir_detalle(
                            detalle,
                            f"Eliminación Orden #{orden.id}",
                        )

                self.db.execute(
                    delete(PagoComandaItem).where(PagoComandaItem.orden_id == orden.id)
                )
                self.db.execute(
                    delete(PagoComanda).where(PagoComanda.orden_id == orden.id)
                )
                self.db.execute(
                    delete(DivisionPagoComanda).where(
                        DivisionPagoComanda.orden_id == orden.id
                    )
                )
                self.db.execute(
                    delete(PagoOnline).where(PagoOnline.orden_id == orden.id)
                )
                self.db.delete(orden)
                self.db.flush()

                if cierre is not None:
                    self._recalcular_cierre(cierre, actor, motivo)

                if mesa_id is not None:
                    SalonService(self.db).liberar_mesa_si_sin_comandas(mesa_id)

                AuditoriaService.registrar(
                    self.db,
                    actor,
                    "ORDEN_ELIMINADA",
                    "orden",
                    orden_id,
                    f"Orden #{orden_id} eliminada definitivamente — motivo: {motivo}",
                    antes=antes,
                    despues={
                        "id": orden_id,
                        "motivo": motivo,
                        "stock_devuelto": devolver_stock,
                        "cierre_recalculado": cierre.id if cierre is not None else None,
                    },
                )

            self.db.commit()
        except Exception:
            self.db.rollback()
            raise

        return {
            "id": orden_id,
            "eliminada": True,
            "motivo": motivo,
            "stock_devuelto": devolver_stock,
            "cierre_recalculado": cierre.id if cierre is not None else None,
        }

    def devolver_item(
        self,
        orden_id: int,
        detalle_id: int,
        cantidad: int,
        motivo: str,
        actor: Usuario,
    ) -> Orden:
        """Devuelve unidades de una línea de una orden PAGADA y recalcula el total.

        Args:
            orden_id: ID de la orden.
            detalle_id: ID de la línea a devolver.
            cantidad: Unidades a devolver (no puede exceder lo vigente).
            motivo: Motivo obligatorio de la devolución.
            actor: Usuario que autoriza la devolución.

        Raises:
            HTTPException 404: si la orden o la línea no existen.
            HTTPException 400: si la orden no está pagada, está archivada o anulada.
            HTTPException 400: si el motivo está vacío o la cantidad es inválida.
        """
        motivo = (motivo or "").strip()
        if not motivo:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="El motivo de la devolución es obligatorio.",
            )
        if cantidad is None or cantidad <= 0:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="La cantidad a devolver debe ser mayor a 0.",
            )

        orden = self.orden_repo.obtener_por_id(orden_id)
        if not orden:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"No se encontró la orden con ID {orden_id}",
            )
        if orden.anulada:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="La orden está anulada.",
            )
        if orden.estado != EstadoOrden.PAGADA:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Solo se pueden devolver ítems de órdenes pagadas.",
            )
        if orden.cierre_caja_id is not None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="No se puede modificar una orden ya archivada en un cierre de caja.",
            )

        detalle = next((d for d in orden.detalles if d.id == detalle_id), None)
        if detalle is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"No se encontró la línea {detalle_id} en la orden {orden_id}.",
            )

        ya_devueltas = detalle.cantidad_devuelta or 0
        vigentes = detalle.cantidad - ya_devueltas
        if cantidad > vigentes:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    f"No se pueden devolver {cantidad} unidades: "
                    f"solo quedan {vigentes} vigentes en la línea."
                ),
            )

        antes_total = {
            "total": str(orden.total),
            "subtotal": str(orden.subtotal),
            "descuento_total": str(orden.descuento_total),
        }
        antes_detalle = {
            "detalle_id": detalle.id,
            "producto_id": detalle.producto_id,
            "cantidad": detalle.cantidad,
            "cantidad_devuelta": ya_devueltas,
        }

        try:
            with self.db.begin_nested():
                detalle.cantidad_devuelta = ya_devueltas + cantidad
                detalle.motivo_devolucion = motivo
                detalle.devuelta_en = ahora_local()

                self._recalcular_totales(orden)
                orden.estado = EstadoOrden.PAGADA

                AuditoriaService.registrar(
                    self.db,
                    actor,
                    "ITEM_DEVUELTO",
                    "orden",
                    orden.id,
                    (
                        f"Devolución de {cantidad} × platillo #{detalle.producto_id} "
                        f"en la orden #{orden.id} — motivo: {motivo}"
                    ),
                    antes={**antes_total, "detalle": antes_detalle},
                    despues={
                        "detalle_id": detalle.id,
                        "producto_id": detalle.producto_id,
                        "cantidad_devuelta": detalle.cantidad_devuelta,
                        "motivo": motivo,
                        "total": str(orden.total),
                    },
                )

            self.db.commit()
            self.db.refresh(orden)
            return orden

        except Exception:
            self.db.rollback()
            raise

    # ================================================================== #
    #  Cambio de estado (con reversión automática al cancelar)            #
    # ================================================================== #

    # Transiciones permitidas del estado de una orden (PAGADA/CANCELADA son terminales).
    TRANSICIONES_VALIDAS: dict[EstadoOrden, set[EstadoOrden]] = {
        EstadoOrden.PENDIENTE: {EstadoOrden.PREPARANDO, EstadoOrden.CANCELADA},
        EstadoOrden.PREPARANDO: {EstadoOrden.ENTREGADA, EstadoOrden.CANCELADA},
        EstadoOrden.ENTREGADA: {EstadoOrden.PAGADA, EstadoOrden.CANCELADA},
        EstadoOrden.PAGADA: set(),
        EstadoOrden.CANCELADA: set(),
    }

    def cambiar_estado(
        self,
        orden_id: int,
        nuevo_estado: EstadoOrden,
        actor: Usuario,
    ) -> Orden:
        """Cambia el estado de la orden validando la máquina de estados.

        Al pasar a CANCELADA revierte el stock de los insumos descontados.

        Raises:
            HTTPException 404: si la orden no existe.
            HTTPException 400: si la transición no está permitida.
        """
        orden = self.orden_repo.obtener_por_id(orden_id)
        if not orden:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"No se encontró la orden con ID {orden_id}",
            )

        permitidos = self.TRANSICIONES_VALIDAS.get(orden.estado, set())
        if nuevo_estado not in permitidos:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    f"No se puede cambiar de '{orden.estado.value}' "
                    f"a '{nuevo_estado.value}'. "
                    f"Transiciones permitidas desde "
                    f"'{orden.estado.value}': "
                    f"{', '.join(e.value for e in permitidos) or '(ninguna)'}"
                ),
            )

        if nuevo_estado == EstadoOrden.PAGADA:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Registre el pago mediante el flujo de pagos de la comanda.",
            )
        if nuevo_estado == EstadoOrden.CANCELADA:
            estado_anterior = orden.estado.value
            try:
                with self.db.begin_nested():
                    pagos = list(self.db.execute(
                        select(PagoComanda)
                        .where(PagoComanda.orden_id == orden_id)
                        .order_by(PagoComanda.id)
                    ).scalars().all())
                    monto_reembolsado = sum(
                        (pago.monto for pago in pagos if pago.monto > 0),
                        Decimal("0.00"),
                    )
                    for pago in pagos:
                        if pago.monto <= 0:
                            continue
                        self.db.add(PagoComanda(
                            orden_id=orden.id,
                            usuario_id=actor.id,
                            metodo_pago=pago.metodo_pago,
                            monto=-pago.monto,
                        ))
                    self.revertir_stock(orden)
                    orden.estado = EstadoOrden.CANCELADA
                    if orden.mesa_id:
                        SalonService(self.db).liberar_mesa_si_sin_comandas(orden.mesa_id)
                    AuditoriaService.registrar(
                        self.db,
                        actor,
                        "COMANDA_CANCELADA",
                        "orden",
                        orden.id,
                        (
                            f"Comanda #{orden.id} cancelada; "
                            f"reembolso registrado: C${monto_reembolsado:.2f}"
                        ),
                        antes={
                            "estado": estado_anterior,
                            "pagos": [
                                {
                                    "pago_id": pago.id,
                                    "metodo_pago": pago.metodo_pago.value,
                                    "monto": str(pago.monto),
                                }
                                for pago in pagos
                            ],
                        },
                        despues={
                            "estado": EstadoOrden.CANCELADA.value,
                            "monto_reembolsado": str(monto_reembolsado),
                        },
                    )
                self.db.commit()
                self.db.refresh(orden)
                return orden
            except Exception:
                self.db.rollback()
                raise

        return self.orden_repo.actualizar_estado(orden, nuevo_estado)

    # ================================================================== #
    #  Venta retroactiva — POST /retroactiva                               #
    # ================================================================== #

    # ================================================================== #
    #  Descuentos                                                         #
    # ================================================================== #

    def aplicar_descuento_item(
        self,
        orden_id: int,
        detalle_id: int,
        tipo: str,
        valor: float,
        motivo: Optional[str] = None,
        actor: Usuario | None = None,
    ) -> Orden:
        """Aplica un descuento (porcentaje o monto) a una línea de la orden.

        Raises:
            HTTPException 404: si la orden o el detalle no existen.
            HTTPException 400: si la orden está pagada o cancelada.
        """
        orden = self.orden_repo.obtener_por_id(orden_id)
        if not orden:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"No se encontró la orden con ID {orden_id}",
            )
        if orden.estado in (EstadoOrden.PAGADA, EstadoOrden.CANCELADA):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="No se puede aplicar descuento a una orden pagada o cancelada.",
            )
        self._validar_sin_pagos_registrados(orden_id)

        detalle = next((d for d in orden.detalles if d.id == detalle_id), None)
        if not detalle:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"No se encontró el detalle con ID {detalle_id} en la orden {orden_id}",
            )

        try:
            with self.db.begin_nested():
                antes = {
                    "descuento_monto": str(detalle.descuento_monto or Decimal("0.00")),
                    "descuento_porcentaje": str(detalle.descuento_porcentaje or Decimal("0.00")),
                    "motivo": detalle.motivo_descuento,
                }
                base_line_total = Decimal(str(detalle.precio_unitario)) * detalle.cantidad

                tipo_normalizado = str(tipo or "").lower().strip()
                if tipo_normalizado == "porcentaje":
                    pct = Decimal(str(valor))
                    detalle.descuento_porcentaje = pct
                    desc_monto = (base_line_total * pct / Decimal("100")).quantize(Decimal("0.01"))
                    detalle.descuento_monto = desc_monto
                else:
                    desc_monto = Decimal(str(valor)).quantize(Decimal("0.01"))
                    detalle.descuento_monto = desc_monto
                    if base_line_total > 0:
                        pct = (desc_monto / base_line_total * Decimal("100")).quantize(Decimal("0.01"))
                    else:
                        pct = Decimal("0.00")
                    detalle.descuento_porcentaje = pct

                detalle.motivo_descuento = motivo

                self._recalcular_totales(orden)
                if actor is not None:
                    AuditoriaService.registrar(
                        self.db,
                        actor,
                        "DESCUENTO_APLICADO",
                        "orden",
                        orden.id,
                        f"Descuento de C${detalle.descuento_monto} aplicado al platillo #{detalle.producto_id} en orden #{orden.id}",
                        antes=antes,
                        despues={
                            "detalle_id": detalle.id,
                            "producto_id": detalle.producto_id,
                            "descuento_monto": str(detalle.descuento_monto or Decimal("0.00")),
                            "descuento_porcentaje": str(detalle.descuento_porcentaje or Decimal("0.00")),
                            "motivo": detalle.motivo_descuento,
                            "total_orden": str(orden.total),
                        },
                    )

            self.db.commit()
            self.db.refresh(orden)
            return orden

        except Exception:
            self.db.rollback()
            raise

    def _aplicar_descuento_global_en_memoria(
        self,
        orden: Orden,
        tipo: str,
        valor: float,
        motivo: Optional[str] = None,
    ) -> Decimal:
        """Reparte un descuento global entre las líneas y recalcula totales.

        No hace commit. Devuelve el monto total descontado.
        """
        current_subtotal = sum(
            Decimal(str(d.precio_unitario)) * d.cantidad
            for d in orden.detalles
        )

        tipo_normalizado = str(tipo or "").lower().strip()
        if tipo_normalizado == "porcentaje":
            pct = Decimal(str(valor))
            desc_total = (current_subtotal * pct / Decimal("100")).quantize(Decimal("0.01"))
        else:
            desc_total = Decimal(str(valor)).quantize(Decimal("0.01"))

        if desc_total > current_subtotal:
            desc_total = current_subtotal

        pct_item = Decimal("0.00")
        if current_subtotal > 0:
            pct_item = (desc_total / current_subtotal * Decimal("100")).quantize(Decimal("0.01"))

        remaining = desc_total
        for d in orden.detalles:
            base_line = Decimal(str(d.precio_unitario)) * d.cantidad
            if remaining > 0 and current_subtotal > 0:
                item_desc = (base_line * pct_item / Decimal("100")).quantize(Decimal("0.01"))
                if item_desc > remaining:
                    item_desc = remaining
                d.descuento_monto = (d.descuento_monto or Decimal("0.00")) + item_desc
                d.descuento_porcentaje = pct_item
                if motivo:
                    d.motivo_descuento = (
                        f"{d.motivo_descuento}; " if d.motivo_descuento else ""
                    ) + f"Global: {motivo}"
                remaining -= item_desc
            else:
                if not d.descuento_monto or d.descuento_monto == 0:
                    d.descuento_monto = Decimal("0.00")
                    d.descuento_porcentaje = Decimal("0.00")

        self._recalcular_totales(orden)
        return desc_total

    def aplicar_descuento_global(
        self,
        orden_id: int,
        tipo: str,
        valor: float,
        motivo: Optional[str] = None,
        actor: Usuario | None = None,
    ) -> Orden:
        """Aplica un descuento global repartido proporcionalmente entre las líneas.

        Raises:
            HTTPException 404: si la orden no existe.
            HTTPException 400: si la orden está pagada o cancelada.
        """
        orden = self.orden_repo.obtener_por_id(orden_id)
        if not orden:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"No se encontró la orden con ID {orden_id}",
            )
        if orden.estado in (EstadoOrden.PAGADA, EstadoOrden.CANCELADA):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="No se puede aplicar descuento a una orden pagada o cancelada.",
            )
        self._validar_sin_pagos_registrados(orden_id)

        try:
            with self.db.begin_nested():
                antes = {
                    "descuento_total": str(orden.descuento_total or Decimal("0.00")),
                    "total": str(orden.total),
                    "detalles": [
                        {
                            "detalle_id": detalle.id,
                            "producto_id": detalle.producto_id,
                            "descuento_monto": str(detalle.descuento_monto or Decimal("0.00")),
                            "descuento_porcentaje": str(detalle.descuento_porcentaje or Decimal("0.00")),
                        }
                        for detalle in orden.detalles
                    ],
                }
                desc_total = self._aplicar_descuento_global_en_memoria(
                    orden, tipo, valor, motivo
                )

                if actor is not None:
                    AuditoriaService.registrar(
                        self.db,
                        actor,
                        "DESCUENTO_GLOBAL_APLICADO",
                        "orden",
                        orden.id,
                        f"Descuento global de C${desc_total} aplicado a la orden #{orden.id}",
                        antes=antes,
                        despues={
                            "descuento_solicitado": str(desc_total),
                            "descuento_total": str(orden.descuento_total or Decimal("0.00")),
                            "total": str(orden.total),
                            "motivo": motivo,
                            "detalles": [
                                {
                                    "detalle_id": detalle.id,
                                    "producto_id": detalle.producto_id,
                                    "descuento_monto": str(detalle.descuento_monto or Decimal("0.00")),
                                    "descuento_porcentaje": str(detalle.descuento_porcentaje or Decimal("0.00")),
                                }
                                for detalle in orden.detalles
                            ],
                        },
                    )

            self.db.commit()
            self.db.refresh(orden)
            return orden

        except Exception:
            self.db.rollback()
            raise

    def _recalcular_totales(self, orden: Orden) -> None:
        """Recalcula subtotal, descuento total y total de la orden desde sus líneas.

        Descuenta las unidades devueltas: la línea factura solo las unidades
        vigentes (cantidad - cantidad_devuelta) y su descuento se prorratea.
        """
        subtotal = Decimal("0.00")
        descuento_total = Decimal("0.00")

        for d in orden.detalles:
            vigentes = d.cantidad - (d.cantidad_devuelta or 0)
            if vigentes <= 0:
                continue
            base = Decimal(str(d.precio_unitario)) * vigentes
            subtotal += base
            descuento_linea = d.descuento_monto or Decimal("0.00")
            if d.cantidad_devuelta and d.cantidad:
                proporcion = Decimal(vigentes) / Decimal(d.cantidad)
                descuento_linea = (descuento_linea * proporcion).quantize(Decimal("0.01"))
            descuento_total += descuento_linea

        orden.subtotal = subtotal
        orden.descuento_total = descuento_total
        orden.total = max(subtotal - descuento_total, Decimal("0.00"))

    def quitar_descuento_item(
        self,
        orden_id: int,
        detalle_id: int,
        actor: Usuario | None = None,
    ) -> Orden:
        """Elimina el descuento de una línea específica de la orden.

        Raises:
            HTTPException 404: si la orden o el detalle no existen.
        """
        orden = self.orden_repo.obtener_por_id(orden_id)
        if not orden:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"No se encontró la orden con ID {orden_id}",
            )
        self._validar_sin_pagos_registrados(orden_id)

        detalle = next((d for d in orden.detalles if d.id == detalle_id), None)
        if not detalle:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"No se encontró el detalle con ID {detalle_id}",
            )

        try:
            with self.db.begin_nested():
                antes = {
                    "detalle_id": detalle.id,
                    "producto_id": detalle.producto_id,
                    "descuento_monto": str(detalle.descuento_monto or Decimal("0.00")),
                    "descuento_porcentaje": str(detalle.descuento_porcentaje or Decimal("0.00")),
                    "motivo": detalle.motivo_descuento,
                }
                detalle.descuento_porcentaje = None
                detalle.descuento_monto = None
                detalle.motivo_descuento = None
                self._recalcular_totales(orden)
                if actor is not None:
                    AuditoriaService.registrar(
                        self.db,
                        actor,
                        "DESCUENTO_RETIRADO",
                        "orden",
                        orden.id,
                        f"Descuento retirado del platillo #{detalle.producto_id} en orden #{orden.id}",
                        antes=antes,
                        despues={
                            "detalle_id": detalle.id,
                            "producto_id": detalle.producto_id,
                            "descuento_monto": "0.00",
                            "descuento_porcentaje": "0.00",
                            "total_orden": str(orden.total),
                        },
                    )

            self.db.commit()
            self.db.refresh(orden)
            return orden

        except Exception:
            self.db.rollback()
            raise

    def _calcular_diferencia_cantidades(
        self,
        producto_id: int,
        cantidad_actual: int,
        cantidad_nueva: int,
    ) -> int:
        """Ajusta el inventario por la diferencia entre la cantidad actual y la nueva.

        Si la cantidad aumenta valida stock y descuenta (SALIDA + gasto); si
        disminuye devuelve los insumos (ENTRADA).
        """
        delta = cantidad_nueva - cantidad_actual
        if delta == 0:
            return 0
        producto = self.menu_repo.obtener_menu_item_por_id(producto_id)
        if not producto:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"El producto con ID {producto_id} no existe",
            )
        for receta in producto.ingredientes_receta:
            if receta.descuento_por_lote:
                continue
            insumo = receta.insumo
            cantidad_base = Decimal(str(receta.cantidad_necesaria)) * abs(delta)
            cantidad = self._convertir_si_necesario(
                receta.unidad_medida_id, insumo, cantidad_base
            )
            if delta > 0:
                if Decimal(str(insumo.cantidad_actual)) < cantidad:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail=(
                            f"No hay suficiente '{insumo.nombre}' en "
                            f"inventario (disponible: "
                            f"{insumo.cantidad_actual}, requerido: {cantidad})"
                        ),
                    )
                insumo.cantidad_actual -= cantidad
                self.db.add(MovimientoInventario(
                    insumo_id=insumo.id,
                    tipo="SALIDA",
                    cantidad=cantidad,
                    motivo=f"Edición de comanda #{producto_id}",
                    fecha=datetime.now(),
                ))
                costo = cantidad * Decimal(str(insumo.costo_unitario))
                if costo > 0:
                    self.gasto_service.registrar_gasto_automatico(
                        insumo_id=insumo.id,
                        concepto=f"Receta: {insumo.nombre} — Edición de comanda",
                        monto=costo,
                    )
            else:
                insumo.cantidad_actual += cantidad
                self.db.add(MovimientoInventario(
                    insumo_id=insumo.id,
                    tipo="ENTRADA",
                    cantidad=cantidad,
                    motivo=f"Edición de comanda #{producto_id} (reducción)",
                    fecha=datetime.now(),
                ))
        return 0

    def _revertir_detalle(self, detalle: DetalleOrden, motivo: str) -> None:
        """Devuelve al inventario los insumos de una línea (ENTRADA de reversión)."""
        producto = self.menu_repo.obtener_menu_item_por_id(detalle.producto_id)
        if not producto:
            return
        for receta in producto.ingredientes_receta:
            if receta.descuento_por_lote:
                continue
            insumo = receta.insumo
            cantidad_base = (
                Decimal(str(receta.cantidad_necesaria)) * detalle.cantidad
            )
            cantidad = self._convertir_si_necesario(
                receta.unidad_medida_id, insumo, cantidad_base
            )
            insumo.cantidad_actual += cantidad
            self.db.add(MovimientoInventario(
                insumo_id=insumo.id,
                tipo="ENTRADA",
                cantidad=cantidad,
                motivo=motivo,
                fecha=datetime.now(),
            ))

    def _sincronizar_detalle_edicion(
        self,
        detalle: DetalleOrden,
        item,
    ) -> None:
        """Actualiza una línea existente al editar la comanda.

        Ajusta inventario por la diferencia de cantidad, refresca el precio
        desde el catálogo y recalcula el descuento de la línea.
        """
        producto = self.menu_repo.obtener_menu_item_por_id(detalle.producto_id)
        precio_unitario = (
            Decimal(str(producto.precio)) if producto else detalle.precio_unitario
        )

        if item.cantidad > detalle.cantidad:
            self._calcular_diferencia_cantidades(
                detalle.producto_id, detalle.cantidad, item.cantidad
            )
        elif item.cantidad < detalle.cantidad:
            self._revertir_detalle(
                DetalleOrden(
                    producto_id=detalle.producto_id,
                    cantidad=detalle.cantidad - item.cantidad,
                    precio_unitario=detalle.precio_unitario,
                ),
                f"Edición de comanda — reducción de {detalle.producto_id}",
            )

        detalle.cantidad = item.cantidad
        detalle.precio_unitario = precio_unitario
        detalle.notas = item.notas

        descuento_monto = item.descuento_monto
        base_linea = precio_unitario * item.cantidad
        if descuento_monto is not None:
            descuento_monto = Decimal(str(descuento_monto)).quantize(Decimal("0.01"))
            if descuento_monto > base_linea:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=(
                        f"El descuento de C${descuento_monto} excede el total "
                        f"del ítem '{producto.nombre if producto else detalle.producto_id}' "
                        f"(C${base_linea})."
                    ),
                )
        if descuento_monto and base_linea > 0:
            detalle.descuento_porcentaje = (
                descuento_monto / base_linea * Decimal("100")
            ).quantize(Decimal("0.01"))
        else:
            detalle.descuento_porcentaje = None
        detalle.descuento_monto = descuento_monto
        detalle.motivo_descuento = item.motivo_descuento if descuento_monto else None

    def editar_orden(
        self,
        orden_id: int,
        items: list,
        actor: Usuario | None = None,
    ) -> Orden:
        """Reemplaza el contenido de una orden con la lista final de ítems enviada.

        Los ítems con ``detalle_id`` se actualizan, los que van sin id se
        agregan y todo detalle existente que no aparezca se elimina; ajusta
        inventario por diferencia y recalcula totales.

        Raises:
            HTTPException 404: si la orden no existe o un detalle no pertenece a ella.
            HTTPException 400: si la orden está pagada o cancelada.
        """
        orden = self.orden_repo.obtener_por_id(orden_id)
        if not orden:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"No se encontró la orden con ID {orden_id}",
            )
        if orden.estado in (EstadoOrden.PAGADA, EstadoOrden.CANCELADA):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    f"No se puede editar una orden {orden.estado.value}"
                ),
            )
        self._validar_sin_pagos_registrados(orden_id)

        ids_validos = {d.id for d in orden.detalles}
        for item in items:
            if item.detalle_id is not None and item.detalle_id not in ids_validos:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail=(
                        f"El detalle con ID {item.detalle_id} no pertenece "
                        f"a la orden #{orden_id}"
                    ),
                )
        ids_enviados = {i.detalle_id for i in items if i.detalle_id is not None}
        for item in items:
            if item.detalle_id is None:
                self.validar_stock_suficiente([
                    DetalleOrdenCreate(
                        producto_id=item.producto_id,
                        cantidad=item.cantidad,
                    )
                ])

        try:
            with self.db.begin_nested():
                estado_original = orden.estado

                vigentes: list[DetalleOrden] = []
                for detalle in list(orden.detalles):
                    if detalle.id not in ids_enviados:
                        self._revertir_detalle(
                            detalle, f"Ítem retirado de Orden #{orden_id}"
                        )
                        self.db.delete(detalle)
                    else:
                        vigentes.append(detalle)

                for item in items:
                    if item.detalle_id is None:
                        continue
                    detalle = next(
                        (d for d in vigentes if d.id == item.detalle_id), None
                    )
                    if detalle is not None:
                        self._sincronizar_detalle_edicion(detalle, item)

                for item in items:
                    if item.detalle_id is not None:
                        continue
                    nuevos, _, _ = self._procesar_detalles(
                        [DetalleOrdenCreate(
                            producto_id=item.producto_id,
                            cantidad=item.cantidad,
                            notas=item.notas,
                            descuento_monto=item.descuento_monto,
                            motivo_descuento=item.motivo_descuento,
                        )],
                        contexto=f"Edición de Orden #{orden_id}",
                    )
                    for detalle in nuevos:
                        detalle.orden_id = orden_id
                        self.db.add(detalle)
                        orden.detalles.append(detalle)
                        vigentes.append(detalle)

                self.db.flush()
                subtotal = Decimal("0.00")
                descuento_total = Decimal("0.00")
                for d in vigentes:
                    base = Decimal(str(d.precio_unitario)) * d.cantidad
                    subtotal += base
                    descuento_total += d.descuento_monto or Decimal("0.00")
                orden.subtotal = subtotal
                orden.descuento_total = descuento_total
                orden.total = max(subtotal - descuento_total, Decimal("0.00"))

                self._registrar_descuentos_de_detalles(
                    orden_id,
                    [d for d in vigentes if d.id is not None and d.descuento_monto],
                    actor,
                )

                if vigentes and estado_original != EstadoOrden.PENDIENTE and not (
                    estado_original == EstadoOrden.ENTREGADA
                    and self._son_todas_bebidas(vigentes)
                ):
                    orden.estado = EstadoOrden.PENDIENTE

            self.db.commit()
            self.db.refresh(orden)
            return orden

        except Exception:
            self.db.rollback()
            raise

    def crear_venta_retroactiva(
        self,
        venta_in: VentaRetroactivaCreate,
        mesero_id: int,
    ) -> Orden:
        """Registra una venta de días pasados ya PAGADA, sin descontar inventario.

        Raises:
            HTTPException 404: si algún producto no existe.
        """
        try:
            with self.db.begin_nested():
                detalles_creados: list[DetalleOrden] = []
                total = Decimal("0.00")

                for item in venta_in.detalles:
                    producto = self.menu_repo.obtener_menu_item_por_id(
                        item.producto_id
                    )
                    if not producto:
                        raise HTTPException(
                            status_code=status.HTTP_404_NOT_FOUND,
                            detail=f"El producto con ID {item.producto_id} no existe",
                        )
                    precio = (
                        Decimal(str(item.precio_unitario))
                        if item.precio_unitario is not None
                        else Decimal(str(producto.precio))
                    )
                    total += precio * item.cantidad
                    detalles_creados.append(DetalleOrden(
                        producto_id=item.producto_id,
                        cantidad=item.cantidad,
                        precio_unitario=precio,
                        notas=item.notas,
                    ))

                ts = datetime.combine(venta_in.fecha, datetime.now().time())
                orden_db = Orden(
                    mesa_id=venta_in.mesa_id,
                    mesero_id=mesero_id,
                    total=total,
                    subtotal=total,
                    descuento_total=Decimal("0.00"),
                    nombre_cliente=venta_in.nombre_cliente,
                    estado=EstadoOrden.PAGADA,
                    es_retroactiva=True,
                    detalles=detalles_creados,
                    fecha_creacion=ts,
                )
                self.orden_repo.crear_orden(orden_db)

                if venta_in.descuento_tipo:
                    self._aplicar_descuento_global_en_memoria(
                        orden_db,
                        venta_in.descuento_tipo,
                        venta_in.descuento_valor,
                        venta_in.descuento_motivo,
                    )

            self.db.commit()
            self.db.refresh(orden_db)
            return orden_db

        except Exception:
            self.db.rollback()
            raise

    # ================================================================== #
    #  Consultas                                                          #
    # ================================================================== #

    def obtener_ordenes(
        self,
        estado: Optional[EstadoOrden] = None,
        mesa_id: Optional[int] = None,
        solo_activas: bool = False,
        limite: Optional[int] = None,
    ) -> List[Orden]:
        """Lista órdenes, opcionalmente filtradas por estado y/o mesa.

        Args:
            estado: Estado exacto a filtrar.
            mesa_id: Mesa cuyas órdenes se quieren.
            solo_activas: Si True, solo PENDIENTE/PREPARANDO/ENTREGADA
                (lo usa el panel de cocina para no traer el historial).
            limite: Máximo de órdenes a devolver (las más recientes primero).
        """
        return self.orden_repo.obtener_ordenes_filtradas(
            estado, mesa_id, solo_activas=solo_activas, limite=limite
        )

    def obtener_orden(self, orden_id: int) -> Orden:
        """Devuelve una orden por id.

        Raises:
            HTTPException 404: si la orden no existe.
        """
        orden = self.orden_repo.obtener_por_id(orden_id)
        if not orden:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"No se encontró la orden con ID {orden_id}",
            )
        return orden
