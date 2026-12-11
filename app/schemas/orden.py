"""
Schemas de órdenes, líneas, descuentos y pagos.
"""

from datetime import date, datetime
from decimal import Decimal
from typing import Optional, List

from pydantic import BaseModel, Field, ConfigDict, model_validator, field_validator

from app.core.clasificacion import es_categoria_bebida
from app.models.orden import EstadoOrden, MetodoPago


# =============================================================================
# DetalleOrden Schemas
# =============================================================================

class DetalleOrdenCreate(BaseModel):
    """Esquema para crear un detalle de orden (ítem del pedido)."""
    producto_id: int = Field(
        ...,
        gt=0,
        description="ID del producto del menú",
        examples=[1]
    )
    cantidad: int = Field(
        ...,
        gt=0,
        description="Cantidad del producto (debe ser mayor que 0)",
        examples=[2]
    )
    precio_unitario: Optional[Decimal] = Field(
        default=None,
        gt=0,
        decimal_places=2,
        description="Precio unitario personalizado (opcional; si no se envía, se usa el precio del catálogo)",
    )
    notas: Optional[str] = Field(
        default=None,
        max_length=255,
        description="Notas especiales (ej: sin cebolla, poco cocido)",
        examples=["Sin cebolla, té frío sin hielo"]
    )
    descuento_monto: Optional[Decimal] = Field(
        default=None,
        gt=0,
        decimal_places=2,
        description="Descuento fijo en Córdobas (C$) a aplicar al ítem al crearlo",
    )
    motivo_descuento: Optional[str] = Field(
        default=None,
        max_length=255,
        description="Motivo del descuento (ej: Cliente frecuente, Promoción)",
    )


class DetalleOrdenResponse(BaseModel):
    """Esquema de respuesta para DetalleOrden."""
    model_config = ConfigDict(from_attributes=True)

    id: int = Field(
        ...,
        description="ID único del detalle"
    )
    orden_id: int = Field(
        ...,
        description="ID de la orden asociada"
    )
    producto_id: int = Field(
        ...,
        description="ID del producto del menú"
    )
    producto_nombre: str = Field(
        default="",
        description="Nombre del producto (eager-loaded)"
    )
    cantidad: int = Field(
        ...,
        description="Cantidad ordenada"
    )
    precio_unitario: Decimal = Field(
        ...,
        decimal_places=2,
        description="Precio unitario base al momento de la venta (congelado)"
    )
    descuento_porcentaje: Optional[Decimal] = Field(
        default=None,
        decimal_places=2,
        description="Porcentaje de descuento aplicado (ej: 15.00 = 15%)"
    )
    descuento_monto: Optional[Decimal] = Field(
        default=None,
        decimal_places=2,
        description="Monto fijo de descuento aplicado"
    )
    motivo_descuento: Optional[str] = Field(
        default=None,
        description="Motivo del descuento (ej: Cliente frecuente, Promoción)"
    )
    notas: Optional[str] = Field(
        default=None,
        description="Notas especiales del ítem"
    )
    cantidad_devuelta: int = Field(
        default=0,
        description="Unidades devueltas de esta línea"
    )
    motivo_devolucion: Optional[str] = Field(
        default=None,
        description="Motivo de la devolución de esta línea"
    )
    devuelta_en: Optional[datetime] = Field(
        default=None,
        description="Fecha y hora de la devolución"
    )
    es_bebida: bool = Field(
        default=False,
        description=(
            "True si el producto pertenece a una categoría de bebidas. "
            "Las bebidas no pasan por cocina: van directo a listo para servir."
        )
    )

    @model_validator(mode='before')
    @classmethod
    def _fill_nombre(cls, data):
        """Completa 'producto_nombre' y 'es_bebida' desde el producto."""
        if not isinstance(data, dict):
            nombre = getattr(data, 'producto_nombre', '') or ''
            producto = getattr(data, 'producto', None)
            if not nombre and producto is not None:
                setattr(data, 'producto_nombre', producto.nombre)
            categoria = getattr(producto, 'categoria', None) if producto else None
            setattr(data, 'es_bebida', es_categoria_bebida(getattr(categoria, 'nombre', None)))
        return data


# =============================================================================
# Orden Schemas
# =============================================================================

class OrdenCreate(BaseModel):
    """Esquema para crear una nueva orden/pedido."""
    mesa_id: Optional[int] = Field(
        default=None,
        gt=0,
        description="ID de la mesa del pedido (null para llevar / venta directa)",
        examples=[1]
    )
    nombre_cliente: Optional[str] = Field(
        default=None,
        max_length=100,
        description="Nombre del cliente (para llevar)",
    )
    detalles: List[DetalleOrdenCreate] = Field(
        ...,
        min_length=1,
        description="Lista de ítems del pedido (al menos uno)",
        examples=[[
            {"producto_id": 1, "cantidad": 2},
            {"producto_id": 3, "cantidad": 1, "notas": "Sin picante"}
        ]]
    )


class OrdenResponse(BaseModel):
    """Esquema de respuesta para Orden."""
    model_config = ConfigDict(from_attributes=True)

    id: int = Field(
        ...,
        description="ID único de la orden"
    )
    mesa_id: Optional[int] = Field(
        default=None,
        description="ID de la mesa (null para venta directa / para llevar)",
    )
    mesero_id: int = Field(
        ...,
        description="ID del mesero que tomó la orden"
    )
    estado: EstadoOrden = Field(
        ...,
        description="Estado actual de la orden"
    )
    total: Decimal = Field(
        ...,
        decimal_places=2,
        description="Total final de la orden (subtotal - descuentos)"
    )
    subtotal: Decimal = Field(
        default=Decimal("0.00"),
        decimal_places=2,
        description="Suma de precios antes de descuentos"
    )
    descuento_total: Decimal = Field(
        default=Decimal("0.00"),
        decimal_places=2,
        description="Monto total descontado"
    )
    nombre_cliente: Optional[str] = Field(
        default=None,
        description="Nombre del cliente (para llevar)"
    )
    fecha_creacion: datetime = Field(
        ...,
        description="Fecha y hora de creación de la orden"
    )
    detalles: List[DetalleOrdenResponse] = Field(
        default_factory=list,
        description="Lista de ítems de la orden"
    )
    anulada: bool = Field(
        default=False,
        description="Indica si la orden fue anulada (devolución total)"
    )
    motivo_anulacion: Optional[str] = Field(
        default=None,
        description="Motivo de la anulación de la orden"
    )
    anulada_por: Optional[int] = Field(
        default=None,
        description="ID del usuario que anuló la orden"
    )
    anulada_en: Optional[datetime] = Field(
        default=None,
        description="Fecha y hora de la anulación"
    )
    metodo_pago: MetodoPago = Field(
        default=MetodoPago.EFECTIVO,
        description="Forma en que el cliente pagó la orden"
    )
    es_retroactiva: bool = Field(
        default=False,
        description="Venta registrada retroactivamente (no descuenta inventario al borrarse)"
    )


class PagarOrdenRequest(BaseModel):
    """Esquema opcional para declarar la forma de pago al cobrar."""
    metodo_pago: Optional[MetodoPago] = Field(
        default=None,
        description="Forma de pago (Efectivo, Tarjeta, Transferencia, Pago en línea)"
    )


class AnularOrdenRequest(BaseModel):
    """Esquema para anular una orden completa con motivo obligatorio."""
    motivo: str = Field(
        ...,
        min_length=3,
        max_length=255,
        description="Motivo obligatorio de la anulación (queda en auditoría)",
        examples=["Cliente devolvió el pedido completo"],
    )


class DevolverItemRequest(BaseModel):
    """Esquema para devolver unidades de una línea de la orden."""
    detalle_id: int = Field(
        ...,
        gt=0,
        description="ID de la línea (DetalleOrden) a devolver parcial o totalmente",
    )
    cantidad: int = Field(
        ...,
        gt=0,
        description="Unidades a devolver de la línea",
    )
    motivo: str = Field(
        ...,
        min_length=3,
        max_length=255,
        description="Motivo obligatorio de la devolución (queda en auditoría)",
        examples=["Plato salió frío"],
    )


class EliminarOrdenRequest(BaseModel):
    """Esquema para borrar definitivamente una orden con motivo obligatorio."""
    motivo: str = Field(
        ...,
        min_length=3,
        max_length=255,
        description="Motivo obligatorio de la eliminación (queda en auditoría)",
        examples=["Registro duplicado por error"],
    )


class AgregarDetallesOrden(BaseModel):
    """Esquema para agregar ítems a una orden existente."""
    detalles: List[DetalleOrdenCreate] = Field(
        ...,
        min_length=1,
        description="Lista de nuevos ítems a agregar a la orden",
    )


class ActualizarEstadoOrden(BaseModel):
    """Esquema simple para actualizar el estado de una orden."""
    estado: EstadoOrden = Field(
        ...,
        description="Nuevo estado de la orden",
        examples=[EstadoOrden.PREPARANDO]
    )


class AgregarItemsOrdenRequest(BaseModel):
    """Esquema canónico para agregar ítems a una orden existente."""
    items: List[DetalleOrdenCreate] = Field(
        ...,
        min_length=1,
        description="Lista de nuevos ítems a agregar a la orden",
    )


class EditarDetalleOrdenItem(BaseModel):
    """Ítem de una comanda en modo edición."""
    detalle_id: Optional[int] = Field(
        default=None,
        gt=0,
        description="ID del DetalleOrden existente (null/omitido = ítem nuevo)",
    )
    producto_id: int = Field(
        ...,
        gt=0,
        description="ID del producto del menú",
    )
    cantidad: int = Field(
        ...,
        gt=0,
        description="Cantidad final del producto (mayor que 0)",
    )
    notas: Optional[str] = Field(
        default=None,
        max_length=255,
        description="Notas especiales del ítem",
    )
    descuento_monto: Optional[Decimal] = Field(
        default=None,
        gt=0,
        decimal_places=2,
        description="Descuento fijo en C$ aplicado al ítem",
    )
    motivo_descuento: Optional[str] = Field(
        default=None,
        max_length=255,
        description="Motivo del descuento",
    )


class EditarOrdenRequest(BaseModel):
    """Esquema para reemplazar el contenido de una comanda abierta.

    La lista `items` es el estado FINAL deseado: los ítems con
    `detalle_id` se actualizan, los que vienen sin `detalle_id` se
    agregan y todo DetalleOrden existente que no aparezca se elimina.
    """
    items: List[EditarDetalleOrdenItem] = Field(
        default_factory=list,
        description="Estado final de los ítems de la comanda (puede quedar vacía)",
    )


class VentaRetroactivaCreate(BaseModel):
    """Esquema para registrar una venta de días pasados."""
    fecha: date = Field(
        ...,
        description="Fecha de la venta (YYYY-MM-DD)",
    )
    mesa_id: Optional[int] = Field(
        default=None,
        gt=0,
        description="ID de la mesa (null para venta directa / para llevar)",
    )
    nombre_cliente: Optional[str] = Field(
        default=None,
        max_length=100,
        description="Nombre del cliente (para llevar)",
    )
    detalles: List[DetalleOrdenCreate] = Field(
        ...,
        min_length=1,
        description="Lista de ítems vendidos (al menos uno)",
    )
    descuento_tipo: Optional[str] = Field(
        default=None,
        description="Tipo de descuento global opcional: 'porcentaje' o 'monto'",
        examples=["porcentaje"],
    )
    descuento_valor: Optional[float] = Field(
        default=None,
        gt=0,
        description="Valor del descuento global (ej: 10 para 10% o 50.00 para C$50)",
    )
    descuento_motivo: Optional[str] = Field(
        default=None,
        max_length=255,
        description="Motivo del descuento global",
    )

    @field_validator("descuento_tipo")
    @classmethod
    def _normalizar_descuento_tipo(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        valor = str(v).strip().lower()
        if not valor or valor in {"ninguno", "ninguna", "sin_descuento", "none"}:
            return None
        return valor

    @model_validator(mode="after")
    def _validar_descuento(self) -> "VentaRetroactivaCreate":
        if self.descuento_tipo is None:
            return self
        if self.descuento_tipo not in {"porcentaje", "monto"}:
            raise ValueError("El tipo de descuento debe ser 'porcentaje' o 'monto'")
        if self.descuento_valor is None or self.descuento_valor <= 0:
            raise ValueError("El valor del descuento debe ser mayor que cero")
        return self


class AplicarDescuentoItemRequest(BaseModel):
    """Esquema para aplicar descuento a un ítem específico de la orden."""
    detalle_id: int = Field(
        ...,
        gt=0,
        description="ID del DetalleOrden a descontar",
    )
    tipo: str = Field(
        ...,
        pattern="^(?i)(porcentaje|monto)$",
        description="Tipo de descuento: 'porcentaje' o 'monto'",
        examples=["porcentaje"],
    )
    valor: float = Field(
        ...,
        gt=0,
        description="Valor del descuento (ej: 15 para 15% o 50.00 para C$50)",
    )
    motivo: Optional[str] = Field(
        default=None,
        max_length=255,
        description="Motivo del descuento (ej: Cliente frecuente, Promoción)",
    )

    @field_validator("tipo")
    @classmethod
    def _normalizar_tipo(cls, v: str) -> str:
        return str(v).lower().strip()


class AplicarDescuentoGlobalRequest(BaseModel):
    """Esquema para aplicar descuento global a toda la orden."""
    tipo: str = Field(
        ...,
        pattern="^(?i)(porcentaje|monto)$",
        description="Tipo de descuento: 'porcentaje' o 'monto'",
        examples=["porcentaje"],
    )
    valor: float = Field(
        ...,
        gt=0,
        description="Valor del descuento global (ej: 10 para 10% o 100.00 para C$100)",
    )
    motivo: Optional[str] = Field(
        default=None,
        max_length=255,
        description="Motivo del descuento global",
    )

    @field_validator("tipo")
    @classmethod
    def _normalizar_tipo(cls, v: str) -> str:
        return str(v).lower().strip()
