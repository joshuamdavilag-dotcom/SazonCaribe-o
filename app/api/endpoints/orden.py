"""
Router de órdenes y comandas.

Crear, editar, cambiar estado, cobrar, dividir pagos, aplicar descuentos,
anular y devolver líneas. Aquí también se disparan las notificaciones push de
nueva comanda y de comanda lista.
"""

from typing import List, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, Path, Query, status
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.api.deps import get_current_user, requerir_permiso, requerir_rol
from app.models.personal import Usuario
from app.schemas.personal import RolEnum
from app.models.orden import EstadoOrden, Orden
from app.schemas.orden import (
    OrdenCreate,
    OrdenResponse,
    ActualizarEstadoOrden,
    AgregarItemsOrdenRequest,
    EditarOrdenRequest,
    VentaRetroactivaCreate,
    AplicarDescuentoItemRequest,
    AplicarDescuentoGlobalRequest,
    AnularOrdenRequest,
    DevolverItemRequest,
    EliminarOrdenRequest,
    PagarOrdenRequest,
)
from app.schemas.pago import (
    PagoComandaCreate,
    EstadoPagosOrdenResponse,
    DivisionPagoPreviewRequest,
    DivisionPagoPreviewResponse,
)
from app.services.orden_service import OrdenService
from app.services.pago_comanda_service import PagoComandaService
from app.services.push_service import ejecutar_notificacion_push

router = APIRouter()


def get_orden_service(db: Session = Depends(get_db)) -> OrdenService:
    """Retorna el servicio de órdenes ligado a la sesión de BD de la petición."""
    return OrdenService(db)


def get_pago_comanda_service(
    db: Session = Depends(get_db),
) -> PagoComandaService:
    """Retorna el servicio de pagos de comanda ligado a la sesión de BD."""
    return PagoComandaService(db)


def _notificar_comanda(
    background_tasks: BackgroundTasks,
    orden: Orden,
) -> None:
    """Avisa a cocina de una comanda nueva... salvo que no haya nada que cocinar.

    Una comanda solo de bebidas nace ``ENTREGADA``: avisar a cocina sería ruido,
    así que se avisa al mesero de que ya puede servirla.
    """
    tipo = (
        "comanda_lista"
        if orden.estado == EstadoOrden.ENTREGADA
        else "nueva_comanda"
    )
    background_tasks.add_task(ejecutar_notificacion_push, orden.id, tipo)



# =====================================================================
#  Venta retroactiva (antes de /{orden_id} para evitar conflicto)
# =====================================================================

@router.post(
    "/retroactiva",
    response_model=OrdenResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Registrar venta de días pasados",
    description=(
        "Crea y paga directamente una orden con fecha específica del pasado. "
        "No descuenta inventario ni bloquea mesas."
    ),
    dependencies=[Depends(requerir_rol([RolEnum.ADMINISTRADOR, RolEnum.GERENTE]))],
)
def crear_venta_retroactiva(
    venta_in: VentaRetroactivaCreate,
    current_user: Usuario = Depends(get_current_user),
    service: OrdenService = Depends(get_orden_service),
) -> OrdenResponse:
    """Registra y paga una orden con fecha pasada, sin afectar inventario ni mesas."""
    return service.crear_venta_retroactiva(venta_in, current_user.id)


# =====================================================================
#  Crear orden
# =====================================================================

@router.post(
    "/",
    response_model=OrdenResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Abrir una nueva orden",
    description="Crea una orden con sus detalles. Descuenta inventario por receta.",
    dependencies=[Depends(get_current_user)],
)
def crear_orden(
    orden_in: OrdenCreate,
    background_tasks: BackgroundTasks,
    current_user: Usuario = Depends(get_current_user),
    service: OrdenService = Depends(get_orden_service),
) -> OrdenResponse:
    """Abre una nueva orden con sus detalles y descuenta el inventario por receta."""
    orden = service.crear_orden(orden_in, current_user.id, current_user)
    _notificar_comanda(background_tasks, orden)
    return orden


# =====================================================================
#  Listar órdenes
# =====================================================================

@router.get(
    "/",
    response_model=List[OrdenResponse],
    summary="Listar órdenes",
    description=(
        "Lista órdenes con filtros opcionales por estado y mesa. "
        "Acepta `solo_activas=true` para excluir las cerradas y `limite` "
        "para acotar la cantidad de filas."
    ),
    dependencies=[Depends(get_current_user)],
)
def listar_ordenes(
    estado: Optional[EstadoOrden] = None,
    mesa_id: Optional[int] = Query(default=None, gt=0),
    solo_activas: bool = Query(
        default=False,
        description="Solo PENDIENTE/PREPARANDO/ENTREGADA (excluye historial)",
    ),
    limite: int = Query(
        default=200,
        ge=1,
        le=500,
        description="Máximo de órdenes a devolver (las más recientes primero)",
    ),
    service: OrdenService = Depends(get_orden_service),
) -> List[OrdenResponse]:
    """Lista las órdenes con filtros opcionales por estado, mesa y cantidad."""
    return service.obtener_ordenes(estado, mesa_id, solo_activas=solo_activas, limite=limite)


# =====================================================================
#  Obtener orden por ID
# =====================================================================

@router.get(
    "/{orden_id}",
    response_model=OrdenResponse,
    summary="Obtener orden por ID",
    description="Obtiene una orden específica con todos sus platos anidados.",
    dependencies=[Depends(get_current_user)],
)
def obtener_orden(
    orden_id: int = Path(..., gt=0),
    service: OrdenService = Depends(get_orden_service),
) -> OrdenResponse:
    """Devuelve una orden específica con todos sus detalles."""
    return service.obtener_orden(orden_id)


# =====================================================================
#  Actualizar estado (legacy)
# =====================================================================

@router.patch(
    "/{orden_id}/estado",
    response_model=OrdenResponse,
    summary="Actualizar estado de la orden",
    description="Modifica el estado de la orden en su ciclo de vida.",
    dependencies=[Depends(get_current_user)],
)
def actualizar_estado(
    background_tasks: BackgroundTasks,
    current_user: Usuario = Depends(get_current_user),
    orden_id: int = Path(..., gt=0),
    body: ActualizarEstadoOrden = ...,
    service: OrdenService = Depends(get_orden_service),
) -> OrdenResponse:
    """Cambia el estado de la orden validando la transición del ciclo de vida."""
    orden = service.cambiar_estado(orden_id, body.estado, current_user)
    if orden.estado == EstadoOrden.ENTREGADA:
        background_tasks.add_task(ejecutar_notificacion_push, orden.id, "comanda_lista")
    return orden


# =====================================================================
#  Agregar ítems — POST canónico
# =====================================================================

@router.post(
    "/{orden_id}/items",
    response_model=OrdenResponse,
    status_code=status.HTTP_200_OK,
    summary="Agregar ítems a una orden existente",
    description=(
        "Añade nuevos productos a una orden abierta, acumula el total "
        "y descuenta los ingredientes del inventario."
    ),
    dependencies=[Depends(get_current_user)],
)
def agregar_items(
    background_tasks: BackgroundTasks,
    orden_id: int = Path(..., gt=0),
    body: AgregarItemsOrdenRequest = ...,
    current_user: Usuario = Depends(get_current_user),
    service: OrdenService = Depends(get_orden_service),
) -> OrdenResponse:
    """Agrega ítems a una orden abierta y descuenta los ingredientes del inventario."""
    orden = service.agregar_items_canonico(orden_id, body.items, current_user)
    _notificar_comanda(background_tasks, orden)
    return orden


# =====================================================================
#  Editar comanda abierta (reemplaza el contenido) — PUT canónico
# =====================================================================

@router.put(
    "/{orden_id}/items",
    response_model=OrdenResponse,
    summary="Editar los ítems de una comanda abierta",
    description=(
        "Reemplaza el contenido de la comanda: actualiza cantidades y "
        "descuentos de los ítems existentes, agrega los nuevos y elimina "
        "los que no aparezcan en la lista enviada. Ajusta inventario."
    ),
    dependencies=[Depends(get_current_user)],
)
def editar_items(
    background_tasks: BackgroundTasks,
    orden_id: int = Path(..., gt=0),
    body: EditarOrdenRequest = ...,
    current_user: Usuario = Depends(get_current_user),
    service: OrdenService = Depends(get_orden_service),
) -> OrdenResponse:
    """Reemplaza el contenido de una comanda abierta y ajusta el inventario."""
    orden = service.editar_orden(orden_id, body.items, current_user)
    _notificar_comanda(background_tasks, orden)
    return orden


# =====================================================================
#  Pagar orden + liberar mesa
# =====================================================================

@router.put(
    "/{orden_id}/pagar",
    response_model=OrdenResponse,
    summary="Pagar orden y liberar mesa",
    description=(
        "Marca la orden como PAGADA y cambia el estado de la mesa "
        "vinculada a LIBRE en una sola transacción. Acepta opcionalmente "
        "la forma de pago para alimentar el análisis de métodos de pago."
    ),
    dependencies=[Depends(get_current_user)],
)
def pagar_orden(
    orden_id: int = Path(..., gt=0),
    body: Optional[PagarOrdenRequest] = None,
    current_user: Usuario = Depends(get_current_user),
    service: OrdenService = Depends(get_orden_service),
) -> OrdenResponse:
    """Marca la orden como pagada y libera la mesa vinculada en una sola transacción."""
    metodo_pago = body.metodo_pago if body else None
    return service.pagar_orden(orden_id, metodo_pago, current_user)


@router.get(
    "/{orden_id}/pagos",
    response_model=EstadoPagosOrdenResponse,
    summary="Consultar pagos y saldo de una comanda",
    dependencies=[Depends(get_current_user)],
)
def estado_pagos_orden(
    orden_id: int = Path(..., gt=0),
    service: PagoComandaService = Depends(get_pago_comanda_service),
) -> EstadoPagosOrdenResponse:
    """Devuelve pagos, saldo pendiente, divisiones y cantidades disponibles."""
    return service.estado_pagos(orden_id)


@router.post(
    "/{orden_id}/pagos/cotizar-division",
    response_model=DivisionPagoPreviewResponse,
    summary="Cotizar la división de un ítem entre comensales",
    dependencies=[Depends(get_current_user)],
)
def cotizar_division_pago(
    orden_id: int = Path(..., gt=0),
    body: DivisionPagoPreviewRequest = ...,
    service: PagoComandaService = Depends(get_pago_comanda_service),
) -> DivisionPagoPreviewResponse:
    """Calcula unidades y montos por persona sin registrar todavía un pago."""
    return service.cotizar_division(
        orden_id,
        body.detalle_id,
        body.cantidad,
        body.personas,
    )


@router.post(
    "/{orden_id}/pagos",
    response_model=EstadoPagosOrdenResponse,
    summary="Registrar un pago parcial o una parte de un ítem",
    dependencies=[Depends(get_current_user)],
)
def registrar_pago_orden(
    orden_id: int = Path(..., gt=0),
    body: PagoComandaCreate = ...,
    current_user: Usuario = Depends(get_current_user),
    service: PagoComandaService = Depends(get_pago_comanda_service),
) -> EstadoPagosOrdenResponse:
    """Registra un cobro y mantiene la comanda abierta mientras quede saldo."""
    if body.items:
        return service.registrar_pago_items(
            orden_id=orden_id,
            metodo_pago=body.metodo_pago,
            usuario=current_user,
            items=body.items,
        )
    return service.registrar_pago(
        orden_id=orden_id,
        metodo_pago=body.metodo_pago,
        usuario=current_user,
        monto=body.monto,
        detalle_id=body.detalle_id,
        cantidad=body.cantidad,
        personas=body.personas,
        parte=body.parte,
        division_id=body.division_id,
    )


# =====================================================================
#  Anulación / devolución de pedidos cobrados (Admin/Gerente)
# =====================================================================

@router.post(
    "/{orden_id}/anular",
    response_model=OrdenResponse,
    summary="Anular una orden pagada",
    description=(
        "Anula una orden PAGADA de la caja abierta (devolución total). "
        "Requiere `motivo` obligatorio; la orden deja de contar en ventas "
        "pero se conserva con autor, fecha y motivo en la auditoría."
    ),
    dependencies=[Depends(requerir_permiso("ordenes_anular"))],
)
def anular_orden(
    orden_id: int,
    body: AnularOrdenRequest,
    current_user: Usuario = Depends(get_current_user),
    service: OrdenService = Depends(get_orden_service),
) -> OrdenResponse:
    """Anula una orden pagada dejando el motivo en auditoría."""
    return service.anular_orden(orden_id, body.motivo, current_user)


@router.delete(
    "/{orden_id}",
    summary="Eliminar definitivamente una orden",
    description=(
        "Borra una orden (abierta, pagada o cancelada, archivada o no) y sus "
        "registros de pago. Devuelve el inventario salvo en ventas retroactivas "
        "y órdenes canceladas. Si pertenecía a un cierre, recalcula el cierre. "
        "Requiere `motivo` obligatorio; queda en auditoría."
    ),
    dependencies=[Depends(requerir_permiso("ordenes_anular"))],
)
def eliminar_orden(
    orden_id: int = Path(..., gt=0),
    body: EliminarOrdenRequest = ...,
    current_user: Usuario = Depends(get_current_user),
    service: OrdenService = Depends(get_orden_service),
) -> dict:
    """Elimina definitivamente una orden y sus registros dependientes."""
    return service.eliminar_orden(orden_id, body.motivo, current_user)


@router.post(
    "/{orden_id}/devolver-item",
    response_model=OrdenResponse,
    summary="Devolver unidades de una línea de la orden",
    description=(
        "Devuelve parte o todas las unidades de una línea de una orden PAGADA "
        "y recalcula el total. Requiere `motivo` obligatorio; queda en auditoría."
    ),
    dependencies=[Depends(requerir_permiso("ordenes_anular"))],
)
def devolver_item(
    orden_id: int,
    body: DevolverItemRequest,
    current_user: Usuario = Depends(get_current_user),
    service: OrdenService = Depends(get_orden_service),
) -> OrdenResponse:
    """Devuelve unidades de una línea de una orden pagada."""
    return service.devolver_item(
        orden_id, body.detalle_id, body.cantidad, body.motivo, current_user
    )


# =====================================================================
#  Descuentos
# =====================================================================

@router.post(
    "/{orden_id}/descuento-item",
    response_model=OrdenResponse,
    summary="Aplicar descuento a un ítem de la orden",
    description="Aplica descuento porcentual o monto fijo a un DetalleOrden específico.",
    dependencies=[Depends(get_current_user)],
)
def aplicar_descuento_item(
    orden_id: int = Path(..., gt=0),
    body: AplicarDescuentoItemRequest = ...,
    current_user: Usuario = Depends(get_current_user),
    service: OrdenService = Depends(get_orden_service),
) -> OrdenResponse:
    """Aplica un descuento porcentual o de monto fijo a un ítem específico."""
    return service.aplicar_descuento_item(
        orden_id, body.detalle_id, body.tipo, body.valor, body.motivo, current_user
    )


@router.post(
    "/{orden_id}/descuento-global",
    response_model=OrdenResponse,
    summary="Aplicar descuento global a la orden",
    description="Aplica descuento porcentual o monto fijo al total de la orden, repartido entre todos los ítems.",
    dependencies=[Depends(get_current_user)],
)
def aplicar_descuento_global(
    orden_id: int = Path(..., gt=0),
    body: AplicarDescuentoGlobalRequest = ...,
    current_user: Usuario = Depends(get_current_user),
    service: OrdenService = Depends(get_orden_service),
) -> OrdenResponse:
    """Aplica un descuento global repartido proporcionalmente entre los ítems."""
    return service.aplicar_descuento_global(
        orden_id, body.tipo, body.valor, body.motivo, current_user
    )


@router.delete(
    "/{orden_id}/descuento-item/{detalle_id}",
    response_model=OrdenResponse,
    summary="Quitar descuento de un ítem",
    description="Elimina el descuento aplicado a un DetalleOrden específico.",
    dependencies=[Depends(get_current_user)],
)
def quitar_descuento_item(
    orden_id: int = Path(..., gt=0),
    detalle_id: int = Path(..., gt=0),
    current_user: Usuario = Depends(get_current_user),
    service: OrdenService = Depends(get_orden_service),
) -> OrdenResponse:
    """Elimina el descuento aplicado a un detalle específico de la orden."""
    return service.quitar_descuento_item(orden_id, detalle_id, current_user)
