"""
Schemas de historial diario, ventas del día y cierre de caja.
"""

from datetime import datetime
from typing import Optional, List

from pydantic import BaseModel, Field, ConfigDict

from app.schemas.gasto import GastoResponse
from app.schemas.orden import OrdenResponse


class CierreCajaResponse(BaseModel):
    """Esquema de respuesta para un cierre de caja."""
    model_config = ConfigDict(from_attributes=True)

    id: int = Field(
        ..., description="ID único del cierre de caja"
    )
    fecha_cierre: datetime = Field(
        ..., description="Fecha y hora del cierre"
    )
    total_ventas: float = Field(
        ..., description="Suma de totales de las órdenes archivadas"
    )
    total_ordenes: int = Field(
        ..., description="Cantidad de órdenes archivadas"
    )
    cerrado_por: Optional[int] = Field(
        default=None, description="ID del usuario que realizó el cierre"
    )


class HistorialDiarioResponse(BaseModel):
    """Resumen del historial del día actual."""
    model_config = ConfigDict(from_attributes=True)

    fecha: str = Field(
        ..., description="Fecha del historial (YYYY-MM-DD)"
    )
    total_ventas: float = Field(
        ..., description="Suma de totales de órdenes pagadas sin archivar"
    )
    total_ordenes: int = Field(
        ..., description="Cantidad de órdenes pagadas sin archivar"
    )
    ordenes: list = Field(
        default_factory=list,
        description="Lista de órdenes pagadas del día",
    )


class VentasDiaResponse(BaseModel):
    """Resumen de ventas del día visible para cualquier rol (sin datos financieros internos)."""
    model_config = ConfigDict(from_attributes=True)

    fecha: str = Field(
        ..., description="Fecha del resumen (YYYY-MM-DD)"
    )
    total_ventas: float = Field(
        ..., description="Suma de totales de órdenes pagadas de la caja abierta"
    )
    total_ordenes: int = Field(
        ..., description="Cantidad de órdenes pagadas de la caja abierta"
    )
    total_descuentos: float = Field(
        ..., description="Suma de descuentos aplicados en las órdenes de la caja abierta"
    )
    es_gestor: bool = Field(
        ..., description="Indica si el usuario puede ver el detalle financiero completo"
    )
    ordenes: list = Field(
        default_factory=list,
        description="Lista de órdenes pagadas del día",
    )


class CierreAutomaticoResponse(BaseModel):
    """Estado del cierre automático de caja a la medianoche (hora Managua)."""

    activo: bool = Field(
        ..., description="Indica si el cierre automático está habilitado"
    )
    ultima_ejecucion: Optional[datetime] = Field(
        default=None, description="Última vez que el sistema cerró la caja solo"
    )
    proxima_ejecucion: Optional[datetime] = Field(
        default=None,
        description="Próxima medianoche local en que se ejecutará el cierre",
    )
    ultima_fecha: Optional[str] = Field(
        default=None, description="Último día local procesado por el cierre automático"
    )


class CierreAutomaticoUpdate(BaseModel):
    """Cuerpo para activar o desactivar el cierre automático de caja."""

    activo: bool = Field(..., description="True para habilitar, False para deshabilitar")


class CierreMensualItem(BaseModel):
    """Cierre de caja individual dentro del historial mensual."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    fecha_cierre: datetime
    total_ventas: float
    total_ordenes: int
    cerrado_por: Optional[int] = None


class TotalesMesResponse(BaseModel):
    """Totales agregados del mes seleccionado."""

    total_ventas: float = Field(
        ..., description="Suma de las órdenes PAGADA del mes"
    )
    total_ordenes: int = Field(
        ..., description="Cantidad de órdenes PAGADA del mes"
    )
    total_gastos: float = Field(
        ..., description="Suma de gastos no eliminados del mes"
    )
    balance_neto: float = Field(
        ..., description="Ventas del mes menos gastos del mes"
    )
    total_cierres: int = Field(
        ..., description="Cantidad de cierres de caja en el mes"
    )


class CierresMensualResponse(BaseModel):
    """Historial mensual de cierres, órdenes y gastos para administración."""

    mes: int
    anio: int
    desde: str
    hasta: str
    cierres: List[CierreMensualItem] = Field(default_factory=list)
    ordenes: List[OrdenResponse] = Field(default_factory=list)
    gastos: List[GastoResponse] = Field(default_factory=list)
    totales: TotalesMesResponse
