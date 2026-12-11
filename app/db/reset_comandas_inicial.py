"""
Limpieza inicial única de comandas, gastos y cierres de caja.

El negocio arranca la contabilidad y la caja en cero: se borran todos los
registros operativos de ventas (órdenes, pagos, divisiones), los gastos y los
cierres de caja. No toca inventario, movimientos de inventario, nómina,
personal, menú ni la bitácora de auditoría.

Se ejecuta SOLO en el arranque del servidor, nunca desde un endpoint o la UI.
Condiciones para ejecutarse una única vez:

- ``settings.RESET_COMANDAS_INICIAL`` es true.
- No existe el marcador ``reset_comandas_inicial`` en ``configuracion_sistema``.
- La fecha local de Managua es igual o posterior a ``RESET_COMANDAS_FECHA``.

El marcador se escribe solo después de confirmar el borrado, por lo que un
fallo deja el proceso reintentable en el siguiente arranque.
"""

import logging

from sqlalchemy import text

from app.core.config import get_settings
from app.core.database import SessionLocal, engine
from app.core.tiempo import ahora_local, hoy_local
from app.services.auditoria_service import AuditoriaService
from app.services.configuracion_service import ConfiguracionService

logger = logging.getLogger(__name__)

MARCADOR_CLAVE = "reset_comandas_inicial"

TABLAS_BORRADAS = (
    "pagos_comanda_items",
    "pagos_comanda",
    "divisiones_pago_comanda",
    "pagos_online",
    "detalles_orden",
    "ordenes",
    "gastos",
    "cierres_caja",
)


def _contar_tabla(db, tabla: str) -> int:
    """Devuelve el número de filas de una tabla, o 0 si no existe."""
    try:
        return int(db.execute(text(f"SELECT COUNT(*) FROM {tabla}")).scalar_one())
    except Exception:
        return 0


def _reiniciar_secuencias(db) -> None:
    """Reinicia los contadores autoincrementales de las tablas borradas."""
    dialecto = engine.dialect.name

    if dialecto == "postgresql":
        for tabla in TABLAS_BORRADAS:
            try:
                secuencia = db.execute(
                    text("SELECT pg_get_serial_sequence(:tabla, 'id')"),
                    {"tabla": tabla},
                ).scalar_one_or_none()
                if not secuencia:
                    continue
                db.execute(text(f"ALTER SEQUENCE {secuencia} RESTART WITH 1"))
            except Exception as error:
                logger.warning("[RESET] No se reinició la secuencia de %s: %s", tabla, error)

    elif dialecto in ("mysql", "mariadb"):
        for tabla in TABLAS_BORRADAS:
            try:
                db.execute(text(f"ALTER TABLE {tabla} AUTO_INCREMENT = 1"))
            except Exception as error:
                logger.warning("[RESET] No se reinició AUTO_INCREMENT de %s: %s", tabla, error)

    else:
        for tabla in TABLAS_BORRADAS:
            try:
                db.execute(
                    text("DELETE FROM sqlite_sequence WHERE name = :tabla"),
                    {"tabla": tabla},
                )
            except Exception:
                pass


def ejecutar_reset_inicial() -> None:
    """Ejecuta la limpieza única si está habilitada y corresponde."""
    settings = get_settings()
    if not settings.RESET_COMANDAS_INICIAL:
        return

    fecha_objetivo = (settings.RESET_COMANDAS_FECHA or "").strip()
    if fecha_objetivo:
        try:
            if hoy_local().isoformat() < fecha_objetivo:
                logger.info(
                    "[RESET] Programado para %s; hoy es %s, se omite por ahora.",
                    fecha_objetivo,
                    hoy_local().isoformat(),
                )
                return
        except Exception as error:
            logger.warning("[RESET] Fecha objetivo inválida '%s': %s", fecha_objetivo, error)

    with SessionLocal() as db:
        try:
            config = ConfiguracionService(db)
            if config.obtener(MARCADOR_CLAVE, ""):
                return

            conteos = {tabla: _contar_tabla(db, tabla) for tabla in TABLAS_BORRADAS}
            total = sum(conteos.values())

            logger.warning(
                "[RESET] Limpieza inicial de comandas habilitada: %s registros.",
                total,
            )

            for tabla in TABLAS_BORRADAS:
                db.execute(text(f"DELETE FROM {tabla}"))

            _reiniciar_secuencias(db)

            AuditoriaService.registrar_sistema(
                db,
                accion="LIMPIEZA_INICIAL_COMANDAS",
                entidad_tipo="sistema",
                entidad_id=None,
                descripcion=(
                    "Limpieza inicial única: se borraron comandas, pagos, "
                    "gastos y cierres de caja para arrancar en cero"
                ),
                antes={"registros": conteos},
                despues={"registros_eliminados": total, "tablas": list(TABLAS_BORRADAS)},
            )

            config.guardar(MARCADOR_CLAVE, ahora_local().isoformat(timespec="seconds"))
            db.commit()
            logger.warning(
                "[RESET] Limpieza inicial completada: %s registros eliminados.", total
            )
        except Exception as error:
            db.rollback()
            logger.error("[RESET] Error en la limpieza inicial: %s", error, exc_info=True)
            raise
