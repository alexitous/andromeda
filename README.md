# Andrómeda — el choque

La colisión de la Vía Láctea y Andrómeda con hasta **un millón de estrellas**, simulada en directo en la GPU del navegador: **https://alexitous.github.io/andromeda/**

Desliza y el tiempo avanza 8.500 millones de años: el acercamiento, el cielo visto desde el Sol, el primer paso, las colas de marea, la danza y la fusión en Lactómeda.

## Cómo funciona

- **Física**: cada estrella es una partícula de prueba en los potenciales de Hernquist (halo + núcleo) de las dos galaxias, el método de Toomre & Toomre (1972). Los halos siguen una órbita precalculada en la CPU con fricción dinámica para que acaben fundiéndose. Unidades kpc · Gyr · 10¹⁰ M☉.
- **GPU**: estado en texturas RGBA32F (1024² = 1.048.576 estrellas en escritorio, 512² en móvil). Un paso *kick-drift-kick* por pasada con MRT (posición y velocidad). El salto de rana es reversible, así que el scroll hacia atrás integra hacia atrás.
- **Render**: puntos aditivos en un búfer HDR con conservación de flujo, pasada multiplicativa de polvo, bloom multinivel y ACES. Los brazos espirales previos al choque son una onda de densidad de render que se apaga con la interacción. Las colas, puentes y la elíptica final salen de la dinámica.
- **El Sol**: la partícula 0, integrada también en la CPU en doble precisión para poder seguirla con la cámara.

Parámetros de URL: `?n=512` (lado de la textura), `?scale=0.7` (resolución), `?sub=20` (subpasos por fotograma), `?snap` (cámara sin suavizado, para pruebas).

## Pruebas

```
npm i
xvfb-run -a node tools/shot.mjs [url] [--mobile] [--ch=0,2]   # capturas por capítulo (N=256 por defecto)
xvfb-run -a node tools/interact.mjs                            # modo libre, línea temporal, vistas
/root/rl-venv/bin/python tools/preview.py 15 0 55 155          # vista previa fuera de línea (numpy)
```
