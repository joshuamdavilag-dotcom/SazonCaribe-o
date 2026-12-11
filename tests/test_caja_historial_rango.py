"""Historial de caja por rango y panel mensual de cierres/órdenes/gastos."""

from datetime import date, datetime
from decimal import Decimal

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.database import Base
import app.models  # noqa: F401  (registra todas las tablas en Base.metadata)
from app.models.caja import CierreCaja
from app.models.gasto import CategoriaGasto, Gasto
from app.models.orden import EstadoOrden, Orden
from app.models.personal import Empleado, Puesto, Usuario
from app.services.caja_service import CajaService


def _session():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    return sessionmaker(bind=engine)()


def _sembrar(db):
    puesto = Puesto(nombre="Administrador", salario_base=Decimal("10000.00"))
    db.add(puesto)
    db.flush()

    empleado = Empleado(
        cedula_identidad="000-000000-0000A",
        nombre="Ana",
        apellido="Lopez",
        puesto_id=puesto.id,
        fecha_ingreso=date(2026, 1, 1),
        salario_base=Decimal("10000.00"),
    )
    db.add(empleado)
    db.flush()

    usuario = Usuario(
        username="admin",
        password_hash="x",
        rol="Administrador",
        empleado_id=empleado.id,
        turno_habilitado=True,
    )
    db.add(usuario)
    db.flush()

    cierre_nov = CierreCaja(
        fecha_cierre=datetime(2026, 11, 5, 22, 0, 0),
        total_ventas=150.00,
        total_ordenes=2,
        cerrado_por=usuario.id,
    )
    cierre_oct = CierreCaja(
        fecha_cierre=datetime(2026, 10, 31, 22, 0, 0),
        total_ventas=10.00,
        total_ordenes=1,
        cerrado_por=usuario.id,
    )
    db.add_all([cierre_nov, cierre_oct])
    db.flush()

    def orden(fecha, total, *, estado=EstadoOrden.PAGADA, anulada=False, cierre=None):
        return Orden(
            mesa_id=None,
            mesero_id=usuario.id,
            estado=estado,
            subtotal=Decimal(str(total)),
            descuento_total=Decimal("0.00"),
            total=Decimal(str(total)),
            fecha_creacion=fecha,
            anulada=anulada,
            cierre_caja_id=cierre.id if cierre else None,
        )

    db.add_all([
        orden(datetime(2026, 11, 10, 12, 0), 100, cierre=cierre_nov),
        orden(datetime(2026, 11, 20, 12, 0), 50, cierre=cierre_nov),
        orden(datetime(2026, 11, 25, 12, 0), 30),
        orden(datetime(2026, 11, 15, 12, 0), 999, estado=EstadoOrden.CANCELADA),
        orden(datetime(2026, 11, 16, 12, 0), 999, anulada=True),
        orden(datetime(2026, 10, 31, 12, 0), 10, cierre=cierre_oct),
    ])

    db.add_all([
        Gasto(
            concepto="Luz",
            monto=Decimal("20.00"),
            categoria=CategoriaGasto.SERVICIOS,
            fecha=datetime(2026, 11, 10, 9, 0),
        ),
        Gasto(
            concepto="Agua",
            monto=Decimal("5.00"),
            categoria=CategoriaGasto.SERVICIOS,
            fecha=datetime(2026, 11, 20, 9, 0),
        ),
        Gasto(
            concepto="Borrado",
            monto=Decimal("999.00"),
            categoria=CategoriaGasto.OTROS,
            fecha=datetime(2026, 11, 12, 9, 0),
            eliminado=True,
        ),
        Gasto(
            concepto="Octubre",
            monto=Decimal("999.00"),
            categoria=CategoriaGasto.OTROS,
            fecha=datetime(2026, 10, 31, 9, 0),
        ),
    ])
    db.commit()


def test_historial_diario_sin_fechas_solo_caja_abierta():
    db = _session()
    try:
        _sembrar(db)
        data = CajaService(db).historial_diario()

        assert data.total_ordenes == 1
        assert float(data.total_ventas) == 30.0
        assert [o.total for o in data.ordenes] == [30.0]
    finally:
        db.close()


def test_historial_diario_por_rango_incluye_archivadas():
    db = _session()
    try:
        _sembrar(db)
        data = CajaService(db).historial_diario(date(2026, 11, 1), date(2026, 11, 30))

        assert data.total_ordenes == 3
        assert float(data.total_ventas) == 180.0
        assert data.fecha == "2026-11-01 a 2026-11-30"
        assert all(o.estado == EstadoOrden.PAGADA and not o.anulada for o in data.ordenes)
    finally:
        db.close()


@pytest.mark.parametrize(
    "inicio,fin",
    [
        (date(2026, 11, 1), None),
        (date(2026, 11, 30), date(2026, 11, 1)),
    ],
)
def test_historial_diario_valida_rango(inicio, fin):
    db = _session()
    try:
        _sembrar(db)
        with pytest.raises(HTTPException) as error:
            CajaService(db).historial_diario(inicio, fin)
        assert error.value.status_code == 400
    finally:
        db.close()


def test_cierres_mensual_calcula_totales_del_mes():
    db = _session()
    try:
        _sembrar(db)
        data = CajaService(db).cierres_mensual(11, 2026)

        assert data.mes == 11 and data.anio == 2026
        assert data.desde == "2026-11-01"
        assert data.hasta == "2026-11-30"
        assert data.totales.total_ventas == 180.0
        assert data.totales.total_ordenes == 3
        assert data.totales.total_gastos == 25.0
        assert data.totales.balance_neto == 155.0
        assert data.totales.total_cierres == 1
        assert len(data.cierres) == 1
        assert len(data.ordenes) == 3
        assert len(data.gastos) == 2
    finally:
        db.close()


def test_cierres_mensual_recorta_listas_sin_tocar_totales():
    db = _session()
    try:
        _sembrar(db)
        data = CajaService(db).cierres_mensual(11, 2026, limite=1)

        assert len(data.ordenes) == 1
        assert len(data.gastos) == 1
        assert data.totales.total_ventas == 180.0
        assert data.totales.total_gastos == 25.0
    finally:
        db.close()


@pytest.mark.parametrize("mes,anio", [(13, 2026), (0, 2026), (11, 1999)])
def test_cierres_mensual_valida_periodo(mes, anio):
    db = _session()
    try:
        with pytest.raises(HTTPException) as error:
            CajaService(db).cierres_mensual(mes, anio)
        assert error.value.status_code == 400
    finally:
        db.close()
