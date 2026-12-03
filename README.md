# RestoOS

Servicio de restaurante de principio a fin, con dos negocios y dos sucursales de ejemplo.

## Arranque

```sh
docker compose up --build
```

Abre http://localhost:3000. En Compose prueba el negocio `lima` o `crisol`, el usuario `owner`, `manager`, `waiter` o `kitchen`, y la contraseña `RestoDemo2026!`. Usa dos ventanas para seguir caja y cocina. El servidor carga los negocios solo al arrancar con `DEMO_MODE=1`, sin sobrescribir datos previos.

La **demo de navegador** se encuentra en `demo/index.html`. Ejecuta el mismo motor de negocio, con datos en `localStorage`. Dos pestañas de un mismo navegador comparten los cambios. Para sincronizar entre dispositivos, hay que operar conectado a la API. Si se abre por HTTPS, o en localhost, registra el service worker.

## Servicio completo

1. En Mesas, muestra el QR o abre el menú de una mesa. Añade platos y modificadores. Revisa los alérgenos y envía el pedido.
2. En Pantalla de cocina, filtra por estación y cambia cada línea de pendiente a preparación y lista.
3. En Caja, aplica un descuento antes del primer pago si corresponde. Registra varios pagos, su medio y sus propinas. Con el saldo completo se cierra la cuenta.
4. En Inventario, revisa el consumo de la receta ya aplicado al enviar el pedido. Registra recepciones y mermas, y consulta el aviso cuando se cruza el mínimo.
5. Con todas las cuentas cobradas, cierra el turno. Revisa ventas por hora, margen por plato y mermas.

La cuenta de dueño gestiona la carta, precios, modificadores, alérgenos y recetas desde Editar menú. Puede crear insumos compartidos en Inventario. Dueño y gerente pueden ajustar el costo y el mínimo por sucursal. Los pedidos ya aceptados conservan sus precios y recetas originales.

Caja registra medios y propinas. El cobro con tarjeta se realiza en el dispositivo de pago del restaurante. Los alérgenos publicados provienen solamente de la receta y los modificadores configurados.

## Arquitectura

- **Next.js** sirve la PWA de sala y operaciones en `apps/web`.
- **NestJS** ofrece autenticación, API REST y Socket.IO en `apps/api`. Un cambio confirmado emite un aviso al canal de negocio y sucursal. Cada cliente autorizado vuelve a leer su vista.
- **PostgreSQL** persiste cada negocio en un agregado JSONB. Cada mutación se serializa con un bloqueo transaccional del negocio. La transacción valida roles, sucursal, inventario, pagos e idempotencia antes de confirmar. El diseño evita inconsistencias entre caja e inventario y está pensado para el piloto.
- **Redis** distribuye eventos Socket.IO entre réplicas cuando se configura `REDIS_URL`.
- **packages/domain** contiene el motor de negocio compartido y las invariantes monetarias y de inventario. La versión de navegador se genera con `node scripts/build-demo.cjs`.
- **Conexión intermitente**. La PWA conserva la interfaz y la última vista operativa. El navegador guarda pedidos salientes que fallan por conexión y los reenvía con la misma clave al reconectar como el mismo usuario y sucursal. El primer acceso a un menú requiere conectividad. Caja y los otros cambios requieren servidor.

## API, pruebas y despliegue

- [Contrato de API](docs/api.md)
- [Despliegue](docs/deploy.md)
- `npm ci && npm test && npm run build`
- Para ejecutar la integración con PostgreSQL y Redis ya disponibles, configura `DATABASE_URL` y `REDIS_URL` y ejecuta `node test/integration.cjs`.

La CI ejecuta pruebas del dominio, compilación y un servicio simulado por HTTP contra PostgreSQL y Redis. Usa commits convencionales, por ejemplo `feat(caja): registra pagos divididos`.
