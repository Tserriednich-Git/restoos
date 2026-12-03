# API de RestoOS

Servicio JSON en el puerto 3001 por defecto. Las rutas con sesión requieren `Authorization: Bearer <token>`. Los importes se expresan en centavos de USD y las cantidades de insumos en la unidad entera configurada. Los errores devuelven `statusCode` y `message`.

| Método | Ruta | Contrato |
| --- | --- | --- |
| GET | `/health` | Disponibilidad del proceso |
| GET | `/settings` | Indica si está activo el seed de prueba |
| POST | `/auth/login` | `{tenant, username, password}` → `{actor, token}` |
| POST | `/guest/:tenant/:branch` | `{code}`, código aleatorio del enlace de mesa → sesión del cliente |
| GET | `/branches/:branch` | Menú, mesas, comandas o reportes según rol y sucursal |
| POST | `/branches/:branch/order` | `{table, lines:[{product, qty, options:[id]}]}`. La sesión QR fija la mesa en el servidor |
| POST | `/branches/:branch/stage` | `{id, line, stage}`, con transición `sent → cooking → ready` |
| POST | `/branches/:branch/discount` | `{id, percent}`, entero de 0 a 100 |
| POST | `/branches/:branch/payment` | `{id, amount, tip, method}`, medio `cash`, `card` o `transfer` |
| POST | `/branches/:branch/adjust` | `{ingredient, qty, kind}`, `receive` o `waste` |
| POST | `/branches/:branch/stock-config` | `{ingredient, cost, low}` en la sucursal actual |
| POST | `/branches/:branch/ingredient` | `{id, name, unit, cost, low}`, alta con existencias en cero en todas las sucursales |
| POST | `/branches/:branch/menu` | `{id, name, station, price, allergens, recipe, options, active}`, alta o edición de un plato compartido |
| POST | `/branches/:branch/close` | `{count}`, efectivo contado |

Toda operación de escritura de sucursal requiere `Idempotency-Key`. Repetir la clave con el mismo usuario, sucursal, acción y datos devuelve el resultado original. Usarla con otros datos devuelve 409.

`recipe` vincula códigos de insumo y cantidades enteras positivas. Cada modificador tiene `{id,name,price,allergens,recipe}`. Ocultar un producto impide pedidos nuevos y conserva los registros históricos. Crear insumos y modificar la carta requiere un dueño con acceso a todas las sucursales del negocio.

## Roles

- Dueño y gerente. Todas las operaciones en sucursales asignadas.
- Mesero. Menú, comandas, mesas y pagos en su sucursal.
- Cocina. Lectura de comandas pendientes con alérgenos y cambios de estado.
- Cliente. Menú y envío de pedidos a la mesa autorizada por el QR.

## Eventos

Conecta Socket.IO con `transports: ["websocket"]`, ruta `/socket.io`, y autenticación `{token, branch}`. Los roles de plantilla autorizados reciben `changed` sin datos de otras mesas ni negocios. Vuelve a consultar la vista REST autorizada después del evento.
