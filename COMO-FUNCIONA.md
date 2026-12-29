# Mis viajes · cómo funciona

```
Tus hojas de Drive  ──►  Apps Script (tu cuenta)  ──►  la app en los dos móviles
   (📱 pestañas)            lee y escribe             guarda copia → va sin red
```

- **Los datos viven en tus hojas.** Editas la hoja, abres la app y ya está. No hace falta tocar GitHub para cambiar un vuelo o un hotel.
- **Sin conexión funciona igual**: la app enseña la última copia que bajó. La red solo hace falta para actualizar.
- **Los gastos del viaje se comparten**: lo que apunta uno lo ve el otro, y queda en la pestaña `📱 Gastos viaje`. Si no hay cobertura, se guarda en el móvil y se sube solo en cuanto vuelve la red (la nube de arriba muestra cuántos quedan).
- **GitHub ya no tiene datos tuyos**: ni localizadores ni nombres. Solo hay que subir archivos cuando cambie el diseño de la app.

---

## 1. Instalación (una vez, unos 10 minutos)

### Paso 1: crea el script

1. Entra en [script.google.com](https://script.google.com) → **Nuevo proyecto**. Llámalo `Mis viajes`.
2. Borra lo que haya en `Código.gs` y pega el contenido de **`apps-script/Codigo.gs`**.
3. Pulsa **＋ › Secuencia de comandos** y llama al nuevo archivo `Semilla`. Pega dentro **`apps-script/Semilla.gs`**.
4. Guarda (icono del disquete).

### Paso 2: crea las pestañas 📱 en tus hojas

1. Arriba, en el desplegable de funciones, elige **`instalar`** y pulsa **Ejecutar**.
2. Google te pedirá permisos: *Revisar permisos › tu cuenta › Configuración avanzada › Ir a Mis viajes (no seguro) › Permitir*. Sale lo de "no seguro" porque el script es tuyo y Google no lo ha revisado; es normal.
3. Cuando el registro diga `Listo`, abre tus hojas **Tenerife**, **Tailandia 2027** y **Japón**: cada una tendrá 7 pestañas nuevas con 📱, ya rellenas con lo que tenía la app.

Tus pestañas de siempre no se tocan. **Precios** y **Mochila** la app las lee tal cual.

### Paso 3: publica el script

1. **Implementar › Nueva implementación**. En el engranaje, elige **Aplicación web**.
2. *Ejecutar como*: **Yo**. *Quién tiene acceso*: **Cualquier usuario**.
3. **Implementar** y copia la **URL de la aplicación web** (acaba en `/exec`).

> "Cualquier usuario" significa que cualquiera con esa URL **y** la clave podría leer tus viajes. La URL es larga y aleatoria y la clave también. No las publiques en ningún sitio.

### Paso 4: sube la app nueva a GitHub

En tu repositorio `viajes`:

1. **Borra la carpeta `datos/`** (abre cada archivo › ⋯ › *Delete file*) y también `COMO-METER-UN-VIAJE.md`.
2. **Add file › Upload files** y arrastra: `index.html`, `app.js`, `app.css`, `sw.js`, `manifest.json` y `COMO-FUNCIONA.md`. Commit.

> Los localizadores siguen en el **historial** de GitHub. Si quieres borrarlos del todo, lo más fácil es borrar el repositorio (*Settings › Delete this repository*) y crearlo de nuevo con los archivos nuevos. Tendrás que volver a activar Pages.

### Paso 5: conecta los móviles

1. En tu móvil, abre la app. La primera vez puede que salga todavía la versión vieja: ciérrala del todo y vuelve a abrirla.
2. Aparece **Conecta tus hojas de viaje**: pega la URL del paso 3 y la clave (está al principio de `Codigo.gs`, en `const CLAVE = "…"`).
3. Elige quién eres. Listo.
4. Para el otro móvil: **Más › Conectar otro móvil** y mándale el enlace por WhatsApp. Al abrirlo en Chrome se configura solo.

**Compruébalo antes de salir:** con los dos móviles conectados, apunta un gasto de prueba en uno. Tiene que salir en el otro y en la pestaña `📱 Gastos viaje`. Luego bórralo (tócalo › *Borrar este gasto*).

---

## 2. El día a día

| Quiero… | Dónde |
|---|---|
| Cambiar un vuelo, tren, bus… | `📱 Transportes` |
| Cambiar un hotel o marcarlo como pagado | `📱 Alojamientos` (columna *Pagado*: SI / NO / PARTE) |
| Añadir planes, restaurantes, ideas | `📱 Itinerario` |
| Cambiar el presupuesto | **Precios** (tu pestaña de siempre) |
| Cambiar la lista de la mochila | **Mochila** (tu pestaña de siempre) |
| Poner el teléfono del seguro | `📱 Emergencia` |
| Cambiar el nombre de un documento | `📱 Documentos` (o el lápiz en la app) |
| Actualizar el tipo de cambio | `📱 Lugares`, columna *1 € =* |

La app se actualiza al abrirla, al volver a ella tras un rato y al pulsar la nube de arriba.

### `📱 Itinerario`, que es la que más vas a usar

Una fila por cosa. Las columnas que importan:

- **Momento**: *mañana*, *tarde* o *noche*, para cuando no tienes hora exacta. Si pones **Hora**, manda la hora.
- **Sin hora ni momento**: la fila se queda donde está, en el orden de la hoja. Si el día empieza con un vuelo de mañana, lo que no tiene hora va después de aterrizar. Si el vuelo es por la tarde, va antes.
- **Tipo**: *desayuno*, *comida*, *cena* o *para comer* hace que salga en el bloque de comidas del día y no en la lista de planes. Varias filas de *comida* el mismo día son opciones entre las que elegir. El resto de tipos solo cambian el icono.
- **Fecha vacía**: sale en *Ideas sin fecha*.
- **Ciudad**: opcional. Si no la pones, la app la deduce del hotel donde dormís.
- **Buscar en Maps**: el nombre del sitio. Si Maps enseña una lista en vez del sitio, pon detrás una barra y su *place ID* de Google: `Small thai restaurant | ChIJITkGioslUDAR8XJjM_0i_vY`. Con el ID, el enlace y la Ruta del día van al sitio exacto. Vale también en `📱 Alojamientos`.
- **Enlace**: opcional. Una dirección web (`https://…`) pegada tal cual: sale como botón dentro del detalle. En barco, tren o bus el botón dice *Ver horario*.
- **Nota**: es el detalle que se abre al pulsar el paso (cómo llegar, precios, avisos). Separa las cosas con ` · ` y cada una sale en su línea. Si empieza por «Tras el check-out», el paso sale justo después de la salida del hotel, aunque no tenga hora. Y si un paso se llama «Check-out…», ese día no sale la línea automática de *Salida* del hotel.

### La pestaña *Ahora*

Cambia según el momento:

- **Antes de salir**: cuenta atrás, el tiempo de los primeros días y el primer trayecto.
- **De viaje**: foto de la ciudad, el plan de hoy, el hotel de esta noche y el próximo trayecto. La tarjeta entera del vuelo sale el día antes, y encima del plan cuando faltan menos de 6 horas. Lo que iba antes de un vuelo ya hecho deja de salir.
- **Al volver**: el resumen del viaje (kilómetros, vuelos, noches, ciudades y gasto). Se ve también en los viajes pasados.

La ciudad, el reloj principal y la moneda de un gasto nuevo salen del último trayecto que ha llegado o de la última entrada de hotel. Un día con vuelo cambia de ciudad al aterrizar.

**El tiempo** viene de [Open-Meteo](https://open-meteo.com/), gratis para uso personal y sin clave. Da hasta 16 días, se actualiza cada 3 horas como mucho y sin conexión enseña lo último que bajó. Las ciudades nuevas las busca solas por el nombre y la zona horaria.

Los **kilómetros** del resumen necesitan que el código del aeropuerto esté en la lista `AEROPUERTOS` de `app.js`. Si falta alguno, no salen.

### La pestaña *Viaje*

Durante el viaje se abre en el día de hoy. Arriba hay una **tira de días**: pulsa uno para saltar a él.

Cada día empieza con una portada: número de día, fecha, ciudad y una foto real de la ciudad (de Unsplash; si no hay foto para esa ciudad o no carga, sale un dibujo) y sigue con una línea de tiempo: planes, comidas, trayectos y hoteles en el orden en que van a pasar. De cada paso se ve solo la hora y qué es; **al pulsarlo se abre el detalle**, con el botón de Maps. Las comidas con varias filas del mismo tipo salen juntas (*Cena · 3 opciones*). La entrada al hotel va siempre al final del día.

Arriba, en la cabecera, una línea fina con las ciudades del viaje y un punto en el día de hoy (antes de salir dice cuántos días faltan).

Debajo de cada día, **Ruta del día en Google Maps**: sale del hotel donde habéis dormido, pasa por todo lo que tenga *Buscar en Maps* y acaba en el hotel de esa noche. Los días que cambiáis de ciudad salen dos botones, uno por ciudad (*Ruta · Bangkok*, *Ruta · Chiang Mai*): cada fila cuenta en la ciudad de su columna *Ciudad*. Las islas (si en *Buscar en Maps* pone isla, island o koh) no entran, porque se llega en barco. Las comidas con varias opciones tampoco. Si hay más de 9 paradas, salen varios botones.

Si en `📱 Viaje › Itinerario completo` pones el enlace de un **Google Doc**, la app enseña lo que haya bajo el título de cada ciudad (en MAYÚSCULAS: BANGKOK, CHIANG MAI) como *A tener en cuenta*, en el primer día que paséis allí. Los párrafos «Día 14:» del documento ya no salen: lo de cada día está en sus pasos, que vienen de `📱 Itinerario`.

---

## 3. Meter un viaje nuevo

1. En Drive, abre la hoja de un viaje anterior › **Archivo › Hacer una copia**.
2. Cambia lo de dentro, empezando por `📱 Viaje` (nombre, fechas, color…) y `📱 Lugares` (cada ciudad con su zona horaria). **Deja vacío el campo ID**: se rellena solo.
3. En la app: **Más › Añadir un viaje** y pega el enlace de la hoja.

Si la hoja no tiene pestañas 📱 (una de las antiguas), el script se las crea vacías.

Para que un viaje viejo deje de salir en la app: `📱 Viaje › Visible en la app = NO`.

---

## 4. Cosas que conviene saber

- **Las zonas horarias son lo importante.** Cada ciudad de Transportes, Alojamientos e Itinerario tiene que estar en `📱 Lugares` escrita **igual**. Si no, la app usa la hora de España y te avisa en *Más › Cosas a revisar en la hoja*.
- **Las horas de los vuelos van en hora local** de cada aeropuerto, como vienen en la reserva. La duración y las escalas las calcula la app.
- **No cambies los ID** de `📱 Transportes` después de subir una tarjeta de embarque: la tarjeta va enganchada a ese ID.
- **Los documentos y las tarjetas de embarque se comparten entre los dos móviles.** Lo que subes en uno va a tu Drive (carpeta `Documentos app`, junto a la hoja del viaje) y a la pestaña `📱 Documentos`; el otro móvil lo baja al actualizar y desde entonces lo ve sin conexión. Sin red, se queda como *Sin subir todavía* y sale solo al volver la cobertura.
- **El nombre** se cambia con el lápiz (en la lista o en el visor) o en la columna *Nombre* de `📱 Documentos`. **Borrar** desde la app lo quita de los dos móviles y manda las imágenes a la papelera de Drive. No borres filas de `📱 Documentos` a mano salvo que quieras quitarlo de los dos móviles: la app hace lo que diga la hoja.
- Las fotos se suben reducidas (2.000 px como mucho). De un PDF se sube la imagen de cada página.
- **Las marcas de la mochila** son de cada móvil (cada uno hace su maleta).
- **Si cambias el código del script** (no las hojas), ve a *Implementar › Gestionar implementaciones › ✏️ › Versión: Nueva versión*. La URL no cambia.
- **Si cambias archivos de la app en GitHub**, sube el número `VERSION` de `sw.js`. Los móviles se recargan solos con la versión nueva. La app busca versión nueva al abrirla, al volver a ella y al pulsar el botón de actualizar, y se recarga sola (desde la v23).
- **Si algo no cuadra**, en el script ejecuta `probar`: el registro dice qué lee de cada hoja y qué avisos hay.
