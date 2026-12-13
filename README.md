<div align="center">

# Transcripción de Informes Médicos con IA Local

**Convierte dictados de voz de diagnóstico por imágenes en informes con formato final, sin que los datos de los pacientes salgan de la PC.**

![Python](https://img.shields.io/badge/Python-3.10%E2%80%933.13-3776AB?logo=python&logoColor=white)
![Windows](https://img.shields.io/badge/Windows-10%20%7C%2011-0078D6?logo=windows&logoColor=white)
![Whisper](https://img.shields.io/badge/ASR-Whisper%20large--v3-412991)
![Ollama](https://img.shields.io/badge/LLM-Gemma%204%2012B%20(Ollama)-000000)
![.NET](https://img.shields.io/badge/App-.NET%20Framework%204.8-512BD4?logo=dotnet&logoColor=white)
![Licencia](https://img.shields.io/badge/licencia-propietaria-lightgrey)

</div>

---

## Índice

- [Qué es](#qué-es)
- [Características](#características)
- [Cómo funciona](#cómo-funciona)
- [Resultados](#resultados)
- [Requisitos](#requisitos)
- [Instalación rápida](#instalación-rápida)
- [Compilar la app de escritorio](#compilar-la-app-de-escritorio)
- [Estructura del repositorio](#estructura-del-repositorio)
- [Documentación](#documentación)
- [Privacidad](#privacidad)
- [Licencia y autoría](#licencia-y-autoría)

## Qué es

En un servicio de diagnóstico por imágenes, los médicos dictan los informes (mamografías, ecografías,
radiografías, tomografías, PET/CT) y una transcriptora los pasa a un formato fijo en Word. Los dictados
son rápidos, abreviados ("colocamos un protocolo normal pero adicionamos…", "le ponemos un 2") y llenos
de jerga, así que transcribirlos a mano lleva mucho tiempo.

Este sistema automatiza ese trabajo **de punta a punta y en forma local**:

1. **Whisper** transcribe el audio con marcas de tiempo por palabra.
2. Un **modelo de lenguaje local (Gemma 4 vía Ollama)** arma el informe usando las plantillas del servicio
   y ejemplos de informes ya corregidos.
3. Una batería de **controles automáticos** compara el informe con el dictado y marca lo que hay que revisar
   (números, lateralidad, categorías Bi-Rads/ACR, datos omitidos, tramos de audio sin transcribir).
4. La transcriptora revisa en una **interfaz web** que reproduce el audio sincronizado con el texto.
5. Se genera el **Word con el formato exacto** del servicio, y la corrección queda como **ejemplo para que la IA aprenda**.

El servidor corre en una PC con placa NVIDIA. Las PC del lugar de trabajo (donde no se puede instalar
software) se conectan con una **app portátil de Windows** que toma los audios del sistema de gestión,
los envía por un túnel cifrado y muestra la misma interfaz de revisión.

## Características

**Transcripción y generación**
- Whisper large-v3 (faster-whisper, CUDA float16) con *prompt* de vocabulario médico y VAD.
- Detección de fragmentos que Whisper omitió y **segunda pasada** solo sobre esos tramos.
- Normalización de números, horas y niveles vertebrales ("veintitrés" → 23, "hora 11" → H11, "L5, S1" → L5-S1).
- Selector de médicos del visor con buscador por nombre o apellido y botón «+» al costado para agregar uno nuevo.
- Selección automática de plantillas, ejemplos (*few-shot*) y referencias según el estudio y el médico.
- Orden de estudios impuesto por código (Mamografía → Ecografía mamaria → Categorización → Transvaginal → Tiroides).

**Revisión asistida**
- Marcas por color con la explicación de cada una (rojo: dato que no coincide; amarillo: duda; turquesa: término no dictado; gris: frase de protocolo).
- Avisos de datos dictados que no quedaron en el informe, partes no transcritas y estudios sin plantilla.
- Audio sincronizado: el cursor del informe resalta el tramo del dictado y la forma de onda; atajos configurables (F2 ubicar la siguiente marca sin iniciar el audio, F5 reproducir/pausa, F6/F7 saltos, F3/F4 velocidad, F10 está bien) y volumen con silenciado.
- Vista previa idéntica al Word (A4, márgenes, Tahoma 12) con editor de formato (F9).
- Autocorrecciones de Word (Normal.dotm) dentro del editor, modo oscuro, modo compacto, paneles ajustables.
- Pegado desde Word con el formato original (alineación, estilos, fuente, tamaño y colores), tanto con Ctrl+V como desde el menú contextual. El texto sin formato se pega alineado a la izquierda y sin negrita heredada.
- Herramientas de formato ocultas en el editor con audio; el botón «Formato» las muestra y recuerda la elección. En la vista ampliada las herramientas permanecen visibles.
- «Todas bien» da por buenas todas las marcas pendientes (con confirmación).

**Aprendizaje y medición**
- Cada informe guardado se convierte en ejemplo; las correcciones repetidas pasan a ser reglas automáticas.
- Historial de % de palabras corregidas, tiempo de revisión y estadísticas por semana, médico y estudio.

**Operación multi-PC**
- Túnel rápido de Cloudflare con descubrimiento automático de la dirección (ntfy.sh).
- Autenticación por PC (llave *Bearer* + cookie de sesión), contraseñas con PBKDF2 y bloqueo por intentos.
- App de escritorio portátil (WinForms + WebView2) con cola cifrada (DPAPI) y **actualización automática verificada**.
- Panel de administración (estado, túnel, PC vinculadas, errores, estadísticas y gestión de médicos) y registro estructurado.

## Cómo funciona

```mermaid
flowchart LR
    subgraph Trabajo["PC del trabajo (sin instalar nada)"]
        SG["Sistema de gestión<br/>(deja el WAV en %TEMP%)"] --> APP["App portátil<br/>WinForms + WebView2"]
    end
    APP -- "HTTPS · túnel Cloudflare" --> SRV
    subgraph Servidor["PC servidor (GPU NVIDIA, datos locales)"]
        SRV["servidor.py<br/>HTTP + interfaz web"] --> W["Whisper large-v3<br/>+ segunda pasada"]
        W --> IA["Gemma 4 12B<br/>(Ollama)"]
        IA --> C["Controles y marcas"]
        C --> REV["Revisión en la interfaz"]
        REV --> DOCX["Word con formato"]
        REV --> APR["Aprendizaje<br/>(ejemplos y reglas)"]
        APR -. "few-shot" .-> IA
    end
```

El panel y la consola consultan `nvidia-smi` para mostrar memoria, uso y temperatura de la GPU, incluidas temperaturas decimales.

La GPU (10 GB) no admite los dos modelos a la vez: el servidor descarga Gemma antes de usar Whisper y libera
Whisper antes de llamar a Gemma. Detalles en [docs/arquitectura.md](docs/arquitectura.md).

## Resultados

Evaluación sobre 33 dictados reales comparados con el informe final escrito a mano:

| Medida | Primera versión | Versión actual |
|---|---|---|
| Palabras a corregir (promedio) | 13,0 % | **9,1 %** |
| Palabras a corregir (mediana) | 9,4 % | **7,7 %** |
| Datos críticos correctos (números, lados, categorías) | — | **94 %** |
| Tiempo de generación por informe (RTX 3080) | — | **≈ 10 s** |

Gemma 4 12B se eligió frente a Qwen 3.5 9B (13 % contra 29 % de palabras a corregir). Metodología en
[docs/pipeline.md](docs/pipeline.md#evaluación).

## Requisitos

| Componente | Requisito |
|---|---|
| Sistema operativo | Servidor: Windows 10/11 o Linux ([docs/linux.md](docs/linux.md)) · PC del trabajo: Windows 10/11 |
| GPU | NVIDIA con ≥ 10 GB de VRAM (probado con RTX 3080) |
| Python | 3.10 a 3.13 (recomendado 3.12) |
| IA local | [Ollama](https://ollama.com) con el modelo `gemma4:12b` |
| App del trabajo | .NET Framework 4.8 y WebView2 Runtime (incluidos en Windows 10/11 actualizados) |

## Instalación rápida

El sistema espera las carpetas de datos **al lado** del código, así que conviene clonar el repositorio
dentro de una carpeta propia con el nombre `sistema`:

```bat
mkdir "C:\Transcripcion" && cd /d "C:\Transcripcion"
git clone https://github.com/RodriEs11/Sistema-de-transcripcion-por-IA.git sistema
cd sistema
instalar.bat                 :: crea .venv, instala dependencias y descarga Whisper (~3 GB)
ollama pull gemma4:12b       :: modelo de lenguaje
interfaz.bat                 :: abre http://127.0.0.1:8765
```

En el primer arranque se crean `configuracion.json` y `conocimiento/` a partir de los archivos de ejemplo.
Después hay que cargar las plantillas propias del servicio (botón **Plantillas** de la interfaz).
Para habilitar el acceso desde otras PC: `configurar_acceso.bat` y luego `iniciar_servidor.bat`.

En **Linux**: `bash instalar.sh` y luego `./interfaz.sh` o `./iniciar_servidor.sh` (y `./servicio.sh instalar`
para que arranque solo). Ver [docs/linux.md](docs/linux.md).

Guía completa: [docs/instalacion.md](docs/instalacion.md).

## Compilar la app de escritorio

La app de las PC del trabajo está en [`cliente_codigo/`](cliente_codigo/) (C# · .NET Framework 4.8 · WebView2).

**En Windows** (con el [.NET SDK](https://dotnet.microsoft.com/download)):

```bat
cd cliente_codigo
dotnet build -c Release
```

**En Linux con Mono** (es como se compilan las versiones publicadas):

```bash
sudo apt install mono-mcs mono-devel
./cliente_codigo/compilar.sh          # genera cliente/Transcripcion.exe
```

> [!IMPORTANT]
> Mono acepta métodos que .NET Framework 4.8 no tiene (por ejemplo `string.TrimEnd(char)`): el programa compila
> pero falla en Windows con *"Método no encontrado"*. Leé las reglas en [docs/compilacion.md](docs/compilacion.md)
> antes de cambiar código de la app.

Para publicar una versión nueva basta con copiar el `.exe` a la carpeta `cliente\` del servidor:
cada PC se actualiza sola después de verificar que la versión nueva funciona con su .NET.

## Estructura del repositorio

```
├── servidor.py              Arranque: crea los objetos del paquete, abre el puerto y los hilos (rutas en transcripcion/http/)
├── informe.py               Modo consola: audios -> Word sin la interfaz (el Word está en transcripcion/informe/word.py)
├── aprender.py              Modo consola: guarda como ejemplos los Word revisados (código en transcripcion/aprendizaje/)
├── importar_informes.py     Modo consola: importa informes Word como referencias (código en transcripcion/conocimiento/)
├── scripts/                 Operación de la instalación: configurar_acceso y configurar_tunel (los abren sus .bat/.sh),
│                            mantenimiento de la cola y del aprendizaje, activación (preparar, verificar el paquete,
│                            rollback de datos) y crear_entorno_pruebas
├── herramientas/            Desarrollo y evaluación: fase1_transcribir (Whisper; --verificar lo usan los instaladores),
│                            verificar_versiones, mediciones (listado, aprendizaje), GPU real y CPU/GPU, comparar_il
├── transcripcion/           Paquete con los módulos reorganizados: asr/ (Whisper y segunda pasada),
│                            texto/ (normalización de números), ia/ (prompt, ejemplos, Ollama),
│                            controles/ (marcas y avisos), conocimiento/ (plantillas y médicos), ajustes,
│                            base, casos, procesamiento, aprendizaje (aprender, correcciones),
│                            acceso (remoto: túnel, llaves y sesiones; admin: permisos del panel),
│                            operacion (mantenimiento, estadísticas, app_cliente, gpu),
│                            http (tabla de rutas y una función por ruta); ver docs/refactor.md
├── web/                     Interfaz de revisión (index.html + css/principal/ + js/principal/), panel de
│                            administración, estadísticas y plantillas/ (entrar, panel)
├── cliente_codigo/          Código fuente de la app de Windows (C#)
├── cliente/                 Carpeta de distribución de la app (solo el manual y el .config se versionan)
├── conocimiento.ejemplo/    Plantillas y reglas de ejemplo (ficticias)
├── configuracion.ejemplo.json
├── vocabulario.txt          Términos médicos sugeridos a Whisper
├── requirements.txt
├── *.bat                    Instalación y arranque en Windows
├── *.sh, linux/             Instalación, arranque y servicio en Linux
├── pruebas/                 Pruebas automáticas (python -m unittest discover -s pruebas) y de navegador (*.cjs)
└── docs/                    Documentación técnica
```

## Documentación

| Documento | Contenido |
|---|---|
| [Arquitectura](docs/arquitectura.md) | Componentes, flujo de un audio, uso de GPU, concurrencia y archivos de un caso |
| [Instalación](docs/instalacion.md) | Puesta en marcha del servidor, del acceso remoto y de las PC del trabajo |
| [Servidor en Linux](docs/linux.md) | Instalación, arranque, servicio de systemd y diferencias con Windows |
| [Uso diario](docs/uso.md) | Flujo de revisión, atajos de teclado y significado de las marcas |
| [Pipeline de IA](docs/pipeline.md) | Transcripción, armado del prompt, controles, aprendizaje y evaluación |
| [Configuración](docs/configuracion.md) | `configuracion.json`, formato de plantillas, reglas, médicos y vocabulario |
| [Acceso remoto](docs/acceso-remoto.md) | Túnel, descubrimiento de la dirección, autenticación y app del trabajo |
| [Compilación](docs/compilacion.md) | Compilar, verificar y publicar la app de escritorio |
| [Administración](docs/administracion.md) | Panel, estadísticas, registros y borrado de informes |
| [API HTTP](docs/api.md) | Rutas del servidor |
| [Seguridad y privacidad](docs/seguridad.md) | Datos que maneja el sistema y cómo se protegen |
| [Desarrollo](docs/desarrollo.md) | Modo simulado, convenciones, pruebas y lecciones aprendidas |
| [Auditoría de rendimiento](docs/historial/auditoria-rendimiento-2026-10-29.md) | Hallazgos de servidor/cliente, mediciones reproducibles y plan de mejora |
| [CI/CD propuesto](docs/ci-cd.md) | Pruebas, compilación reproducible, promoción controlada y recuperación |
| [Persistencia y recuperación](docs/persistencia.md) | Borradores, confirmaciones verificadas, cola cifrada, recepción atómica y recuperación ante fallos |
| [Cola persistente del servidor](docs/cola-servidor.md) | Recuperación tras caídas, FIFO, pausas, resultados confirmados y respaldo SQLite sin detener el servidor |
| [Activación coordinada](docs/historial/activacion-coordinada.md) | Preparación 1.22/2026.10.46, piloto pc-test, verificaciones, respaldos privados y rollback conservando trabajo |
| [CI y listado de casos](docs/historial/ci-listado.md) | Segunda etapa implementada, mediciones y estado real de despliegue |
| [Editor A4 y audio](docs/editor-audio.md) | Paginación parcial, fondo de onda reutilizable, pruebas y límites |
| [Word y aprendizaje](docs/word-aprendizaje.md) | Guardado atómico, aprendizaje en segundo plano, recuperación y pruebas |
| [Aprendizaje incremental](docs/aprendizaje-incremental.md) | Correcciones por ejemplo, historial indexado, migración y exportación |
| [Lotes y procesamiento de IA](docs/ia-lotes.md) | Espera acotada, reutilización ASR, cachés y métricas para GPU |
| [Validación en GPU real](docs/historial/validacion-gpu.md) | Lotes 1/2/4 en RTX 3080: tiempos, capacidad, protocolo sintético y recomendación |
| [Historial de cambios](CHANGELOG.md) | Versiones del servidor y de la app |

## Privacidad

- **Todo el procesamiento es local**: audio, transcripción, IA y documentos quedan en la PC servidor.
- El túnel solo expone la interfaz web, protegida por autenticación; ningún dato clínico pasa por servicios de terceros
  más allá del transporte cifrado de Cloudflare.
- El nombre del paciente se usa solo para identificar el caso en la lista: **nunca** se envía a la IA ni va al informe.
- Este repositorio **no contiene datos de pacientes, plantillas reales, credenciales ni configuraciones**
  (ver [.gitignore](.gitignore) y [docs/seguridad.md](docs/seguridad.md)).

## Licencia y autoría

Desarrollado por **Rodrigo Espíndola**. © 2026 — Todos los derechos reservados.
El código se publica solo para consulta; ver [LICENSE](LICENSE).
