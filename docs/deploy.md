# Despliegue

Docker Compose está configurado como piloto local con datos ficticios y credenciales de laboratorio. La API y la aplicación quedan enlazadas a 127.0.0.1 para esa configuración.

Para alojar el piloto en un entorno separado:

1. Crea bases PostgreSQL y Redis privadas. Mantén un volumen persistente o copias de seguridad de PostgreSQL.
2. Construye la imagen con `docker build -t restoos .`. La misma imagen corre la API con `npm run start --workspace @restoos/api` y la web con `npm run start --workspace @restoos/web`.
3. Configura `DATABASE_URL`, `REDIS_URL`, un `SESSION_SECRET` aleatorio de al menos 32 bytes y `PUBLIC_WEB_ORIGINS` con los orígenes web exactos. La web necesita `PUBLIC_API_ORIGIN` con la URL de la API accesible desde los navegadores. Sirve ambas mediante HTTPS y permite WebSockets en el proxy.
4. Para alojar un sandbox de prueba, usa `DEMO_MODE=1` y una contraseña de prueba propia en `DEMO_PASSWORD`. Mantén el sandbox separado de datos reales y limita el acceso al entorno. La contraseña del seed solo se aplica al crear nuevos usuarios.
5. Fuera del modo de prueba, usa el CLI de provisión una vez que la API haya creado el esquema. Este piloto no incluye alta autoservicio ni recuperación de contraseñas. Antes de usarlo con clientes agrega limitación de solicitudes en el proxy, observabilidad y verificaciones de recuperación.

## Provisionar negocios y cuentas

Configura `DATABASE_URL` en el entorno privado del operador. Inyecta `RESTO_PASSWORD` como secreto de al menos 12 caracteres. Para crear un negocio vacío y su cuenta de dueño, define `RESTO_TENANT_ID`, `RESTO_TENANT_NAME` y opcionalmente `RESTO_USERNAME` (por defecto `owner`), `RESTO_TABLES_PER_BRANCH` (por defecto 6) y `RESTO_BRANCHES` (por defecto una sucursal `centro`).

Ejemplo de `RESTO_BRANCHES` para dos establecimientos: `[{"id":"centro","name":"Sucursal Centro"},{"id":"norte","name":"Sucursal Norte"}]`.

```sh
node scripts/provision.cjs tenant
```

Para crear una cuenta adicional en un negocio existente, configura `RESTO_TENANT_ID`, `RESTO_USERNAME`, `RESTO_PASSWORD`, `RESTO_ROLE` (`manager`, `waiter` o `kitchen`) y `RESTO_USER_BRANCHES` (códigos separados por comas).

```sh
node scripts/provision.cjs staff
```

Los comandos rechazan duplicados sin cambiar datos existentes. El nuevo dueño puede cargar insumos, recetas y precios desde la web.

La demo estática se puede alojar publicando los archivos de `demo/` en HTTPS. Es una simulación independiente que conserva sus datos en cada navegador.
