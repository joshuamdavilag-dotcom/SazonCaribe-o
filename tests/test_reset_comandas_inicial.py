"""Limpieza inicial única de comandas, gastos y cierres de caja."""

from datetime import datetime
from decimal import Decimal
from types import SimpleNamespace

from sqlalchemy import create_engine, select, text
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.database import Base
import app.models  # noqa: F401  (registra todas las tablas en Base.metadata)
import app.db.reset_comandas_inicial as reset
from app.models.auditoria import RegistroAuditoria
from app.models.caja import CierreCaja
from app.models.configuracion import ConfiguracionSistema
from app.models.gasto import CategoriaGasto, Gasto
from app.models.inventario import Insumo, MovimientoInventario, UnidadMedida
from app.models.menu import CategoriaMenu, MenuItem
from app.models.orden import DetalleOrden, EstadoOrden, Orden
from app.models.pago import PagoOnline
from app.models.pago_comanda import DivisionPagoComanda, PagoComanda, PagoComandaItem
from app.models.personal import Empleado, Puesto, Usuario


def _engine():
    return create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )


def _configurar(monkeypatch, engine, *, activo=True, fecha="2020-01-01"):
    monkeypatch.setattr(reset, "engine", engine)
    monkeypatch.setattr(reset, "SessionLocal", sessionmaker(bind=engine))
    monkeypatch.setattr(
        reset,
        "get_settings",
        lambda: SimpleNamespace(
            RESET_COMANDAS_INICIAL=activo,
            RESET_COMANDAS_FECHA=fecha,
        ),
    )


def _sembrar(db):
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

    usuario = Usuario(
        username="admin",
        password_hash="x",
        rol="Administrador",
        empleado_id=empleado.id,
        turno_habilitado=True,
    )
    db.add(usuario)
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

    insumo = Insumo(
        nombre="Tomate",
        cantidad_actual=Decimal("10.00"),
        unidad_medida_id=unidad.id,
        stock_minimo=Decimal("1.00"),
        costo_unitario=Decimal("2.00"),
    )
    db.add(insumo)
    db.flush()
    db.add(MovimientoInventario(
        insumo_id=insumo.id,
        tipo="ENTRADA",
        cantidad=Decimal("10.00"),
        motivo="Compra inicial",
        fecha=datetime(2026, 12, 1, 8, 0, 0),
    ))

    cierre = CierreCaja(
        fecha_cierre=datetime(2026, 12, 1, 12, 0, 0),
        total_ventas=100.00,
        total_ordenes=1,
        cerrado_por=usuario.id,
    )
    db.add(cierre)
    db.flush()

    orden = Orden(
        mesa_id=None,
        mesero_id=usuario.id,
        estado=EstadoOrden.PAGADA,
        subtotal=Decimal("100.00"),
        descuento_total=Decimal("0.00"),
        total=Decimal("100.00"),
        fecha_creacion=datetime(2026, 12, 1, 12, 0, 0),
        cierre_caja_id=cierre.id,
    )
    db.add(orden)
    db.flush()

    detalle = DetalleOrden(
        orden_id=orden.id,
        producto_id=plato.id,
        cantidad=1,
        precio_unitario=Decimal("100.00"),
    )
    db.add(detalle)
    db.flush()

    division = DivisionPagoComanda(
        orden_id=orden.id,
        detalle_orden_id=detalle.id,
        cantidad=1,
        personas=1,
        inicio_cantidad=1,
        creada_por=usuario.id,
    )
    db.add(division)
    db.flush()

    pago = PagoComanda(
        orden_id=orden.id,
        usuario_id=usuario.id,
        metodo_pago="EFECTIVO",
        monto=Decimal("100.00"),
    )
    db.add(pago)
    db.flush()

    db.add(PagoComandaItem(
        pago_id=pago.id,
        orden_id=orden.id,
        detalle_orden_id=detalle.id,
        cantidad=1,
        monto=Decimal("100.00"),
    ))

    db.add(PagoOnline(
        orden_id=orden.id,
        proveedor="test",
        referencia="ref-1",
        clave_idempotencia="idem-1",
        monto=Decimal("100.00"),
        moneda="NIO",
    ))

    db.add(Gasto(
        concepto="Luz",
        monto=Decimal("500.00"),
        categoria=CategoriaGasto.SERVICIOS,
        fecha=datetime(2026, 12, 1, 9, 0, 0),
        cierre_caja_id=cierre.id,
    ))
    db.commit()


def _contar(db, tabla):
    return int(db.execute(text(f"SELECT COUNT(*) FROM {tabla}")).scalar_one())


def test_reset_borra_tablas_operativas_y_deja_marcador(monkeypatch):
    engine = _engine()
    Base.metadata.create_all(bind=engine)
    _configurar(monkeypatch, engine)

    with sessionmaker(bind=engine)() as db:
        _sembrar(db)

    reset.ejecutar_reset_inicial()

    with sessionmaker(bind=engine)() as db:
        for tabla in reset.TABLAS_BORRADAS:
            assert _contar(db, tabla) == 0, tabla

        assert _contar(db, "insumos") == 1
        assert _contar(db, "movimientos_inventario") == 1

        marcador = db.get(ConfiguracionSistema, reset.MARCADOR_CLAVE)
        assert marcador is not None and marcador.valor

        acciones = db.execute(select(RegistroAuditoria.accion)).scalars().all()
        assert "LIMPIEZA_INICIAL_COMANDAS" in acciones


def test_reset_es_idempotente_gracias_al_marcador(monkeypatch):
    engine = _engine()
    Base.metadata.create_all(bind=engine)
    _configurar(monkeypatch, engine)

    with sessionmaker(bind=engine)() as db:
        _sembrar(db)

    reset.ejecutar_reset_inicial()

    with sessionmaker(bind=engine)() as db:
        db.add(Gasto(
            concepto="Después del reset",
            monto=Decimal("10.00"),
            categoria=CategoriaGasto.OTROS,
            fecha=datetime(2026, 12, 2, 9, 0, 0),
        ))
        db.commit()

    reset.ejecutar_reset_inicial()

    with sessionmaker(bind=engine)() as db:
        assert _contar(db, "gastos") == 1


def test_reset_respeta_flag_apagado(monkeypatch):
    engine = _engine()
    Base.metadata.create_all(bind=engine)
    _configurar(monkeypatch, engine, activo=False)

    with sessionmaker(bind=engine)() as db:
        _sembrar(db)

    reset.ejecutar_reset_inicial()

    with sessionmaker(bind=engine)() as db:
        assert _contar(db, "ordenes") == 1
        assert db.get(ConfiguracionSistema, reset.MARCADOR_CLAVE) is None


def test_reset_espera_la_fecha_programada(monkeypatch):
    engine = _engine()
    Base.metadata.create_all(bind=engine)
    _configurar(monkeypatch, engine, fecha="2999-01-01")

    with sessionmaker(bind=engine)() as db:
        _sembrar(db)

    reset.ejecutar_reset_inicial()

    with sessionmaker(bind=engine)() as db:
        assert _contar(db, "ordenes") == 1
        assert db.get(ConfiguracionSistema, reset.MARCADOR_CLAVE) is None
