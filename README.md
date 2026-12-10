# FLSUN Pen Plotter (PlotterCAM)

My old FLSUN Super Racer delta 3D printer, converted into a pen plotter, with a web app to draw, import images, SVG or DXF files and send them to the machine.

![Type: Personal experiment](https://img.shields.io/badge/Type-Personal%20experiment-blue)
![Status: Working prototype](https://img.shields.io/badge/Status-Working%20prototype-orange)
![Category: Embedded](https://img.shields.io/badge/Category-Embedded-purple)
![Klipper](https://img.shields.io/badge/Klipper-Moonraker-B12F35)
![FastAPI](https://img.shields.io/badge/FastAPI-009688?logo=fastapi&logoColor=white)
![React + Vite + Tailwind](https://img.shields.io/badge/React-Vite%20%2B%20Tailwind-61DAFB?logo=react&logoColor=black)
![Docker](https://img.shields.io/badge/Docker-2496ED?logo=docker&logoColor=white)

![FLSUN Pen Plotter poster: the delta printer with a pen, and drawings of a world map and the HI (Hardonk Industries) logo](project_poster.png)

## 📚 Contents

- [Project Description](#project-description)
- [How it works](#operation)
- [Technology and engineering decisions](#technology)
- [Project structure](#structure)
- [File guide](#files)
- [Installation and setup](#setup)
- [Project photos](#photos)
- [Authors and contributions](#authors)
- [Future work](#future)

<a id="project-description"></a>
## 🎯 Project Description

This was a fun "one-day try". After moving to a better 3D printer, my FLSUN Super Racer was sadly sitting in a corner, so I decided to make it useful again: drawing technical reports, CAD files, or anything really, with a pen.

The printer already ran **Klipper** with my earlier modifications, so turning it into a plotter was fairly straightforward. On top of it I developed a **web GUI** where you can draw or import images and preview the result before sending it to the machine.

What I learned: how the **SVG format** really works, and how hard it is to convert a raster image into clean SVG paths.

<a id="operation"></a>
## ⚙️ How It Works

1. **Open the web app** (`http://<pc-ip>:3000`). It shows an A4 sheet with the origin at the centre and a dashed green circle: the area the delta can actually reach (`print_radius: 132`). The app warns when a stroke goes outside it.
2. **Create the drawing:**
   - draw with 2D CAD tools: point, line, rectangle, circle, arc, regular polygon, polyline, spline and text, with grid and object snapping;
   - write text with **14 single-stroke fonts** (Hershey, EMS…), designed for a pen rather than filled letters;
   - **import SVG** (outlines only, one layer per colour), **DXF**, or **images and PDFs**, which are vectorised on the server.
3. **Organise layers:** each layer has a colour and an order, and can include a **pause to change pen** before it. You can send one layer, a selection or all of them.
4. **Preview the G-code:** travel moves are dashed in red, strokes are drawn in the layer colour with their order number.
5. **Plot:** the file is uploaded to Moonraker and started as a normal print, with progress, pause/resume and stop. The machine panel also offers homing, pen up/down, XY/Z jogging, sheet-zero setting, emergency stop and a G-code console.

The generated G-code has no extrusion: **pen down** = sheet zero − extra pressure, **pen up** = sheet zero + lift (3 mm by default). Default speeds: drawing `F600`, travel `F3000`.

<a id="technology"></a>
## 🛠️ Technology and Engineering Decisions

| Technology or component | Role in this build | What I personally did |
| --- | --- | --- |
| FLSUN Super Racer (delta) + Klipper | Motion platform | Reused my already-modified printer, mounted a pen and adapted the Klipper config (e.g. `minimum_z_position` below the sheet) |
| Moonraker API | Remote control of Klipper | Upload + print, status, jog, homing, emergency stop, firmware restart from the app |
| FastAPI (Python) | Backend: projects, settings, Moonraker proxy, job sending | Wrote the API and the per-layer job filtering |
| React + Vite + Tailwind | 2D CAD canvas, layers, machine panel | Adapted the stack and the CAD tools from my CNC_V3 web app to an A4 sheet |
| Pillow + potrace, `pdf2image` | Image/PDF → bitmap → SVG | Built the vectorisation pipeline with brightness, contrast, blur, threshold and edge options |
| `ezdxf` | DXF → SVG | Exploded blocks, approximated curves with segments and grouped by colour |
| Hershey / EMS fonts | Single-stroke text | Generated the font data with `scripts/build_fonts.py` |
| Docker Compose | Deployment | One container on port 3000, projects and settings in a `data/` volume |

### 🔍 Engineering Spotlight: From pixels to pen strokes

**Why I used it:** a pen can only follow lines. A photo or a scanned drawing is a grid of pixels, so it must first become **vector paths**, and each path must then become pen-down / pen-up moves in a sensible order.

**Implementation:**
- [`backend/image_proc.py`](backend/image_proc.py) prepares the image (brightness, contrast, blur, invert, edge detection, threshold, dilation) and vectorises it with **potrace** into SVG. PDFs are rasterised first.
- [`backend/dxf_proc.py`](backend/dxf_proc.py) turns DXF drawings into the same SVG format.
- In the frontend, SVG outlines are flattened into strokes (fills are ignored) and sorted per layer with a **nearest-neighbour** order, reversing open strokes when that shortens the travel.
- This is exactly the hard part mentioned above: the threshold and cleanup settings decide whether the result is a clean drawing or a cloud of tiny strokes.

<a id="structure"></a>
## 🔧 Project Structure

```
Browser (React canvas: CAD tools, layers, preview)
   │  REST /api
   ▼
FastAPI backend (Docker, port 3000)
   ├── projects / settings ──▶ data/ (volume)
   ├── image / PDF ──▶ Pillow + potrace ──▶ SVG ─┐
   ├── DXF ──▶ ezdxf ──▶ SVG ────────────────────┴─▶ canvas layers ──▶ G-code
   └── job start / machine commands
          │  HTTP
          ▼
Moonraker ──▶ Klipper ──▶ FLSUN Super Racer with pen
```

<a id="files"></a>
## 📁 File Guide

| File or folder | Why open it? |
| --- | --- |
| [`backend/app.py`](backend/app.py) | API: settings, projects, Moonraker proxy, job start/stop/resume, image and DXF endpoints |
| [`backend/image_proc.py`](backend/image_proc.py) | Image/PDF → SVG vectorisation pipeline |
| [`backend/dxf_proc.py`](backend/dxf_proc.py) | DXF → SVG converter |
| [`frontend/src/`](frontend/src) | React app: canvas, CAD tools, layers, G-code generation, machine panel |
| [`frontend/scripts/build_fonts.py`](frontend/scripts/build_fonts.py) | Regenerates the single-stroke fonts |
| [`docker-compose.yml`](docker-compose.yml), [`Dockerfile`](Dockerfile) | Container build and run |
| [`.env.example`](.env.example) | `MOONRAKER_URL`, `MOONRAKER_API_KEY`, `PORT` |
| `media/` | Photos of plotted drawings |
| `project_poster.png` | Project poster |

<a id="setup"></a>
## 🚀 Installation and Setup

**Requirements:** a printer running Klipper + Moonraker with a pen mounted instead of the hotend, and Docker with Docker Compose on a PC in the same network.

1. **Prepare:** in `printer.cfg`, set `minimum_z_position` below the sheet zero (e.g. `-5`), otherwise Klipper refuses to lower the pen. An `ADC out of range` error on the disconnected hotend thermistor also shuts Klipper down and must be fixed first.
2. **Configure:**
   ```bash
   git clone https://github.com/lucahardonk/Flsun_plotter.git
   cd Flsun_plotter
   cp .env.example .env     # set MOONRAKER_URL (use the IP if the .home name doesn't resolve in the container)
   ```
3. **Run:** `docker compose up -d --build`, then open `http://localhost:3000`.
4. **Verify:** the machine panel shows Klipper as **ready**. Press **Home**, put a sheet in the centre, draw a circle and send it: the pen should trace it inside the green reachable area.

For development without Docker: `cd backend && pip install -r requirements.txt && python3 app.py` (port 3000) and `cd frontend && npm install && npm run dev` (port 5174, proxies `/api`).

<a id="photos"></a>
## 🖼️ Project Photos

![World map drawn with a pen by the plotter](media/plot_world_map.jpg)

*A world map plotted from a vector file: thin coastlines and borders show how precise the delta is, even with a pen.*

![HI (Hardonk Industries) logo outline drawn by the plotter on paper](media/plot_hi_logo.jpg)

*The HI (Hardonk Industries) logo plotted as an outline, the same logo I cut with my CNC.*

<a id="authors"></a>
## 👤 Authors and Contributions

- **Luca Hardonk** converted the printer, configured Klipper and built the PlotterCAM web app (adapted from his CNC_V3 web app).
- The single-stroke fonts come from the Hershey fonts and EMS/OFL fonts of the [`hersheytext`](https://www.npmjs.com/package/hersheytext) package (see `frontend/src/lib/fonts/LICENSE.md`).

<a id="future"></a>
## 🔭 Future Work

- **What I'd add:** I recently discovered that there are **local models that turn any picture into SVG**. I want to try one, running on my small AI PC, in place of the current threshold + potrace pipeline.
- **What I'd do differently:** the delta can't reach the corners and the top/bottom edges of an A4 sheet. A smaller default sheet area, or automatic scaling into the reachable circle, would avoid strokes that can't be drawn.
