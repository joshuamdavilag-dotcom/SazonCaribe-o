"""Venta retroactiva: descuento global y marca es_retroactiva."""

from datetime import date, datetime
from decimal import Decimal

import pytest
from pydantic import ValidationError
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.database import Base
import app.models  # noqa: F401  (registra todas las tablas en Base.metadata)
from app.models.menu import CategoriaMenu, MenuItem
from app.models.orden import EstadoOrden
from app.models.personal import Empleado, Puesto, Usuario
from app.schemas.orden import DetalleOrdenCreate, VentaRetroactivaCreate
from app.services.orden_service import OrdenService


def _session():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    db = sessionmaker(bind=engine)()
    _sembrar(db)
    return db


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

    db.add(Usuario(
        username="admin",
        password_hash="x",
        rol="Administrador",
        empleado_id=empleado.id,
        turno_habilitado=True,
    ))
    categoria = CategoriaMenu(nombre="Platos", descripcion="t")
    db.add(categoria)
    db.flush()
    db.add(MenuItem(
        nombre="Sopa",
        precio=Decimal("100.00"),
        disponible=True,
        categoria_id=categoria.id,
    ))
    db.commit()


def _venta(**kwargs):
    base = {
        "fecha": date(2026, 12, 1),
        "nombre_cliente": "Cliente",
        "detalles": [DetalleOrdenCreate(producto_id=1, cantidad=2)],
    }
    base.update(kwargs)
    return VentaRetroactivaCreate(**base)


def _crear(db, venta):
    usuario = db.query(Usuario).one()
    return OrdenService(db).crear_venta_retroactiva(venta, usuario.id)


def test_venta_retroactiva_sin_descuento():
    db = _session()
    try:
        orden = _crear(db, _venta())

        assert orden.estado == EstadoOrden.PAGADA
        assert orden.es_retroactiva is True
        assert Decimal(str(orden.subtotal)) == Decimal("200.00")
        assert Decimal(str(orden.descuento_total)) == Decimal("0.00")
        assert Decimal(str(orden.total)) == Decimal("200.00")
    finally:
        db.close()


def test_venta_retroactiva_descuento_porcentaje():
    db = _session()
    try:
        orden = _crear(db, _venta(
            descuento_tipo="porcentaje",
            descuento_valor=10,
            descuento_motivo="Promoción",
        ))

        assert Decimal(str(orden.subtotal)) == Decimal("200.00")
        assert Decimal(str(orden.descuento_total)) == Decimal("20.00")
        assert Decimal(str(orden.total)) == Decimal("180.00")

        detalle = orden.detalles[0]
        assert Decimal(str(detalle.descuento_monto)) == Decimal("20.00")
        assert Decimal(str(detalle.descuento_porcentaje)) == Decimal("10.00")
        assert "Promoción" in (detalle.motivo_descuento or "")
    finally:
        db.close()


def test_venta_retroactiva_descuento_monto():
    db = _session()
    try:
        orden = _crear(db, _venta(descuento_tipo="monto", descuento_valor=50))

        assert Decimal(str(orden.descuento_total)) == Decimal("50.00")
        assert Decimal(str(orden.total)) == Decimal("150.00")
    finally:
        db.close()


def test_venta_retroactiva_tipo_ninguno_no_descuenta():
    db = _session()
    try:
        orden = _crear(db, _venta(descuento_tipo="ninguno"))

        assert Decimal(str(orden.descuento_total)) == Decimal("0.00")
        assert Decimal(str(orden.total)) == Decimal("200.00")
    finally:
        db.close()


@pytest.mark.parametrize(
    "kwargs",
    [
        {"descuento_tipo": "otro", "descuento_valor": 10},
        {"descuento_tipo": "porcentaje"},
        {"descuento_tipo": "porcentaje", "descuento_valor": 0},
    ],
)
def test_venta_retroactiva_valida_descuento(kwargs):
    with pytest.raises(ValidationError):
        _venta(**kwargs)
