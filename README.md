<div align="center">

<h1>Wayfind</h1>

<p><strong>Say where. Get the whole trip.</strong></p>

<p>
  A multi-agent AI travel planner. Describe a trip in plain English and a team of
  specialists researches flights, stays and weather, then returns one plan you can
  follow day by day.
</p>

<p>
  <a href="#quick-start">Quick start</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#deployment">Deployment</a> ·
  <a href="#api">API</a> ·
  <a href="#contributing">Contributing</a>
</p>

<p>
  <img src="https://img.shields.io/badge/python-3.11-0a6a86?style=flat-square" alt="Python 3.11">
  <img src="https://img.shields.io/badge/FastAPI-backend-0a6a86?style=flat-square" alt="FastAPI">
  <img src="https://img.shields.io/badge/LangGraph-multi--agent-0a6a86?style=flat-square" alt="LangGraph">
  <img src="https://img.shields.io/badge/PostgreSQL-Neon-0a6a86?style=flat-square" alt="PostgreSQL">
  <img src="https://img.shields.io/badge/docker-ready-0a6a86?style=flat-square" alt="Docker">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0-e8643f?style=flat-square" alt="License: GPL-3.0"></a>
</p>

<!--
  Add after deploying:
  <p><a href="https://YOUR-LIVE-URL"><strong>Live demo</strong></a></p>
  <img src="docs/screenshot-light.png" alt="Wayfind, light theme" width="49%">
  <img src="docs/screenshot-dark.png" alt="Wayfind, dark theme" width="49%">
-->

</div>

---

## Overview

Planning a trip usually means six browser tabs: one for flights, one for hotels,
one for the forecast, and a notes app where it all has to be stitched together.

Wayfind replaces that with one sentence.

> *Plan a relaxed 5 day trip to Rome and Florence in September for two people.*

Specialist agents work on that request in parallel. One looks at how to get there,
one finds places to stay, one checks the weather for your dates. A final pass
combines their findings into a single plan with a daily schedule and a cost
estimate. It usually takes **30 to 90 seconds**.

## Features

| | |
|---|---|
| **One readable plan** | Summary, flights, hotels, weather, itinerary and budget, with a jump bar between sections |
| **Checkable sources** | Hotel results list the real pages the search drew on |
| **Conversation first** | Type a request, or use the trip builder to fill in route, dates, travellers, budget and interests |
| **Follow-ups that remember** | Ask for a cheaper plan, a slower pace or a different area, and the plan continues from the same thread |
| **Honest loading** | A live timer and a stop button. No invented stages or progress bars |
| **Two themes** | A beach-toned light theme and a mountain-toned dark theme |
| **Responsive** | Layouts tested from 320px phones to wide desktops |
| **Portable output** | Copy the plan, download it as Markdown, or print it |
| **Bring your own keys** | Set credentials in the settings drawer for the current session, or keep them in the server's `.env` |

## How it works

```mermaid
flowchart LR
    A[Your request] --> B[Flights]
    A --> C[Hotels]
    A --> D[Weather]
    B --> E[Planner]
    C --> E
    D --> E
    E --> F[Plan: itinerary, costs, tips]
```

| Specialist | Source | Produces |
|---|---|---|
| Flights | Aviation data and the language model | Likely airports, airlines on the route, typical duration, an estimated fare range |
| Hotels | Tavily web search | Places to stay matched to destination and budget, with source pages |
| Weather | OpenWeather | Current conditions and outlook, with travel advice |
| Planner | Groq language model | The day-by-day itinerary and cost estimate, assembled from the above |

Each conversation is a thread. Follow-up messages continue from the same plan, and
thread state is stored in PostgreSQL.

## Tech stack

| Layer | Technology |
|---|---|
| Agents | LangGraph |
| Language model | Groq |
| Backend | FastAPI, Uvicorn |
| Data | Tavily, OpenWeather, AviationStack |
| Storage | PostgreSQL (Neon), optional Redis cache |
| Frontend | Vanilla HTML, CSS and JavaScript, served by FastAPI |
| Packaging | uv, Docker |

## Quick start

**Requirements**

- Python 3.11 and [uv](https://docs.astral.sh/uv/)
- A PostgreSQL database. A free [Neon](https://neon.tech/) project works well.
- API keys, all with free tiers: [Groq](https://console.groq.com/),
  [Tavily](https://tavily.com/), [AviationStack](https://aviationstack.com/),
  [OpenWeather](https://openweathermap.org/api)

**Install**

```bash
uv sync
```

**Configure.** Create `.env` in the project root:

```dotenv
# Required
GROQ_API_KEY=your_groq_key
DATABASE_URL=postgresql://user:password@host:5432/dbname

# Data services
TAVILY_API_KEY=your_tavily_key
AVIATIONSTACK_API_KEY=your_aviationstack_key
OPENWEATHER_API_KEY=your_openweather_key

# Optional
GROQ_MODEL=openai/gpt-oss-20b
```

**Run**

```bash
uv run python app.py
```

Open <http://127.0.0.1:8000>. A green **API connected** indicator in the top bar
means you are ready. If it reads **No live API**, open settings and add the
missing keys.

## Configuration

| Variable | Required | Purpose |
|---|:---:|---|
| `GROQ_API_KEY` | Yes | Runs the planning agents |
| `DATABASE_URL` | Yes | Stores conversation threads |
| `TAVILY_API_KEY` | Yes | Hotel search |
| `AVIATIONSTACK_API_KEY` | Yes | Airport and airline lookups |
| `OPENWEATHER_API_KEY` | Yes | Weather and forecasts |
| `GROQ_MODEL` | No | Change the model without editing code |
| `HOST` | No | Bind address. Defaults to `127.0.0.1` |
| `PORT` | No | Port. Defaults to `8000` |
| `RELOAD` | No | Auto-reload in development. Set `false` in production |

`.env` is ignored by Git. Never commit real keys.

Keys entered in the settings drawer are validated against the real service, held
in server memory for that session only, and never sent back to the page. **Reset**
drops them and falls back to the server's `.env`.


## API

The same endpoints the interface uses are available to any client.

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/` | The app |
| `POST` | `/api/travel` | Plan or refine a trip |
| `GET` | `/api/config` | Which credentials are configured, and their source. Never returns a secret |
| `POST` | `/api/config` | Set credentials for this session |
| `DELETE` | `/api/config` | Clear session credentials |
| `GET` | `/health` | Liveness and readiness |

```http
POST /api/travel
Content-Type: application/json

{ "message": "5 days in Lisbon in May", "thread_id": null }
```

The response contains `thread_id`, `answer` (the full plan in Markdown),
`flight_results`, `hotel_results`, `weather_results`, `itinerary` and `llm_calls`.
Send the returned `thread_id` with the next message to continue the same plan.

Status codes: `400` empty message, `428` missing credential, `500` failed planning run.

## Project layout

```
app.py                  FastAPI app and routes
src/
  api/                  session handling and key validation
  clients/              external service clients and cache
  config/               settings and per-session credentials
  graph/                LangGraph agents and runner
frontend/
  templates/index.html  the single page
  static/css/           styles and theme tokens
  static/js/            app logic and a small Markdown renderer
Dockerfile              production image
docker-compose.yml      app and Redis for local use
```

## Limitations

- **Prices are estimates.** Fares, hotel rates and costs come from model reasoning
  over search results. Confirm with the airline or hotel before booking.
- **Flights are not live inventory.** Wayfind suggests airports, airlines and typical
  durations. It does not search live schedules or fares, and free AviationStack
  plans do not include every endpoint.
- **Forecasts are short range.** Dates far in the future are summarised from
  seasonal patterns.

## Contributing

Contributions are welcome.

1. Fork the repository and create a branch: `git checkout -b feature/your-change`
2. Follow [Quick start](#quick-start) to run it locally
3. Keep each pull request focused on one change and match the surrounding style
4. Check the app works end to end before opening the pull request
5. Never commit `.env` or any API key

Found a bug? Open an issue with what you did, what you expected, what happened,
and any terminal output.

## Credits and license

Wayfind builds on
[TravelBrain](https://github.com/KalyanM45/TravelBrain-Multi-Agent-AI-Travel-Planner)
by Kalyan M., released under the GPL-3.0. The interface and theming have been
redesigned. See [NOTICE](NOTICE) for details.

Fast inference by [Groq](https://groq.com/). Live data from
[Tavily](https://tavily.com/), [AviationStack](https://aviationstack.com/) and
[OpenWeather](https://openweathermap.org/).

Licensed under the **GNU General Public License v3.0**. See [LICENSE](LICENSE).