"""Eliminación definitiva de comandas con devolución de stock y recálculo de cierre."""

from datetime import datetime
from decimal import Decimal

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.database import Base
import app.models  # noqa: F401  (registra todas las tablas en Base.metadata)
from app.models.auditoria import RegistroAuditoria
from app.models.caja import CierreCaja
from app.models.inventario import Insumo, MovimientoInventario, UnidadMedida
from app.models.menu import CategoriaMenu, MenuItem, Receta
from app.models.orden import DetalleOrden, EstadoOrden, Orden
from app.models.personal import Empleado, Puesto, Usuario
from app.services.orden_service import OrdenService


def _session():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    return sessionmaker(bind=engine)()


def _sembrar(
    db,
    *,
    estado: EstadoOrden = EstadoOrden.PAGADA,
    es_retroactiva: bool = False,
    con_cierre: bool = False,
):
    puesto = Puesto(nombre="Administrador", salario_base=Decimal("10000.00"))
    db.add(puesto)
    db.flush()

    empleado = Empleado(
        cedula_identidad="000-000000-0000A",
        nombre="Ana",
        apellido="Lopez",
        puesto_id=puesto.id,
        fecha_ingreso=datetime(2026, 1, 1).date(),
        salario_base=Decimal("10000.00"),
    )
    db.add(empleado)
    db.flush()

    actor = Usuario(
        username="admin",
        password_hash="x",
        rol="Administrador",
        empleado_id=empleado.id,
        turno_habilitado=True,
    )
    db.add(actor)
    db.flush()

    unidad = UnidadMedida(
        nombre="Unidad",
        abreviatura="und",
        tipo_magnitud="UNIDAD",
        factor_conversion=1.0,
    )
    db.add(unidad)
    db.flush()

    categoria = CategoriaMenu(nombre="Platos", descripcion="t")
    db.add(categoria)
    db.flush()

    plato = MenuItem(
        nombre="Sopa",
        precio=Decimal("100.00"),
        disponible=True,
        categoria_id=categoria.id,
    )
    db.add(plato)
    db.flush()

    insumo = Insumo(
        nombre="Tomate",
        cantidad_actual=Decimal("10.00"),
        unidad_medida_id=unidad.id,
        stock_minimo=Decimal("1.00"),
        costo_unitario=Decimal("2.00"),
    )
    db.add(insumo)
    db.flush()

    db.add(Receta(
        menu_item_id=plato.id,
        insumo_id=insumo.id,
        cantidad_necesaria=Decimal("2.000"),
        unidad_medida_id=unidad.id,
        descuento_por_lote=False,
    ))

    cierre = None
    if con_cierre:
        cierre = CierreCaja(
            fecha_cierre=datetime(2026, 12, 1, 12, 0, 0),
            total_ventas=100.00,
            total_ordenes=1,
            cerrado_por=actor.id,
        )
        db.add(cierre)
        db.flush()

    orden = Orden(
        mesa_id=None,
        mesero_id=actor.id,
        estado=estado,
        subtotal=Decimal("100.00"),
        descuento_total=Decimal("0.00"),
        total=Decimal("100.00"),
        fecha_creacion=datetime(2026, 12, 1, 12, 0, 0),
        es_retroactiva=es_retroactiva,
        cierre_caja_id=cierre.id if cierre else None,
    )
    db.add(orden)
    db.flush()

    db.add(DetalleOrden(
        orden_id=orden.id,
        producto_id=plato.id,
        cantidad=1,
        precio_unitario=Decimal("100.00"),
    ))
    db.commit()
    return {
        "actor": actor,
        "orden": orden,
        "insumo": insumo,
        "cierre": cierre,
    }


def test_eliminar_orden_pagada_devuelve_stock():
    db = _session()
    try:
        datos = _sembrar(db)
        orden_id = datos["orden"].id

        resultado = OrdenService(db).eliminar_orden(
            orden_id, "Error de cobro", datos["actor"]
        )

        assert resultado["eliminada"] is True
        assert resultado["stock_devuelto"] is True
        assert db.get(Orden, orden_id) is None

        insumo = db.get(Insumo, datos["insumo"].id)
        assert Decimal(str(insumo.cantidad_actual)) == Decimal("12.00")

        movimiento = db.execute(
            select(MovimientoInventario).where(
                MovimientoInventario.insumo_id == insumo.id,
                MovimientoInventario.tipo == "ENTRADA",
            )
        ).scalars().one()
        assert Decimal(str(movimiento.cantidad)) == Decimal("2.00")

        acciones = db.execute(select(RegistroAuditoria.accion)).scalars().all()
        assert "ORDEN_ELIMINADA" in acciones
    finally:
        db.close()


@pytest.mark.parametrize(
    "kwargs",
    [
        {"es_retroactiva": True},
        {"estado": EstadoOrden.CANCELADA},
    ],
)
def test_eliminar_orden_sin_devolver_stock(kwargs):
    db = _session()
    try:
        datos = _sembrar(db, **kwargs)
        orden_id = datos["orden"].id

        resultado = OrdenService(db).eliminar_orden(
            orden_id, "Limpieza de prueba", datos["actor"]
        )

        assert resultado["stock_devuelto"] is False
        assert db.get(Orden, orden_id) is None

        insumo = db.get(Insumo, datos["insumo"].id)
        assert Decimal(str(insumo.cantidad_actual)) == Decimal("10.00")
        movimientos = db.execute(
            select(MovimientoInventario).where(
                MovimientoInventario.insumo_id == insumo.id
            )
        ).scalars().all()
        assert movimientos == []
    finally:
        db.close()


def test_eliminar_orden_archivada_recalcula_cierre():
    db = _session()
    try:
        datos = _sembrar(db, con_cierre=True)
        orden_id = datos["orden"].id
        cierre_id = datos["cierre"].id

        resultado = OrdenService(db).eliminar_orden(
            orden_id, "Venta duplicada", datos["actor"]
        )

        assert resultado["cierre_recalculado"] == cierre_id

        cierre = db.get(CierreCaja, cierre_id)
        assert Decimal(str(cierre.total_ventas)) == Decimal("0.00")
        assert cierre.total_ordenes == 0

        acciones = db.execute(select(RegistroAuditoria.accion)).scalars().all()
        assert "CIERRE_CAJA_RECALCULADO" in acciones
    finally:
        db.close()


def test_eliminar_orden_valida_motivo_y_existencia():
    db = _session()
    try:
        datos = _sembrar(db)
        servicio = OrdenService(db)

        with pytest.raises(HTTPException) as motivo_vacio:
            servicio.eliminar_orden(datos["orden"].id, "   ", datos["actor"])
        assert motivo_vacio.value.status_code == 400

        with pytest.raises(HTTPException) as inexistente:
            servicio.eliminar_orden(99999, "No existe", datos["actor"])
        assert inexistente.value.status_code == 404

        assert db.get(Orden, datos["orden"].id) is not None
    finally:
        db.close()
