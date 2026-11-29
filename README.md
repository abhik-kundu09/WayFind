<h1 align="center">Wayfind</h1>

<p align="center"><strong>Say where. Get the whole trip.</strong></p>

<p align="center">
  A multi-agent AI travel planner. Describe a trip in plain English and a team of
  specialists researches flights, stays and weather, then hands back one plan you
  can follow, day by day.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/python-3.11-0a6a86.svg" alt="Python 3.11">
  <img src="https://img.shields.io/badge/FastAPI-backend-0a6a86.svg" alt="FastAPI">
  <img src="https://img.shields.io/badge/LangGraph-agents-0a6a86.svg" alt="LangGraph">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--3.0-e8643f.svg" alt="License: GPL-3.0"></a>
</p>

---

## Contents

- [The idea](#the-idea)
- [How a plan is made](#how-a-plan-is-made)
- [What you get](#what-you-get)
- [Quick start](#quick-start)
- [Configuration](#configuration)
- [Using Wayfind](#using-wayfind)
- [API](#api)
- [Project layout](#project-layout)
- [Good to know](#good-to-know)
- [Troubleshooting](#troubleshooting)
- [Contributing](#contributing)
- [Credits and license](#credits-and-license)

---

## The idea

Planning a trip usually means six browser tabs: one for flights, one for hotels,
one for the forecast, and a notes app where it all has to be stitched together.

Wayfind replaces that with one sentence.

> *Plan a relaxed 5 day trip to Rome and Florence in September for two people.*

Behind that sentence, specialists go to work in parallel. One looks at how to get
there. One finds places to stay. One checks what the sky will be doing while you
are away. A final pass weaves their findings into a single plan with a daily
schedule and a cost estimate. It typically takes **30 to 90 seconds**, instead of
an afternoon.

## How a plan is made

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
| Flights | Aviation data + the language model | Likely airports, airlines on the route, typical duration, an estimated fare range |
| Hotels | Tavily web search | Places to stay matched to destination and budget, with the pages they came from |
| Weather | OpenWeather | Current conditions and outlook, with travel advice |
| Planner | Groq language model | The day-by-day itinerary and a cost estimate, assembled from the above |

Each conversation is a thread. Follow-ups such as *"make it cheaper"* or *"add a
day trip"* continue from the same plan instead of starting over. Thread state is
kept in PostgreSQL.

## What you get

- **A single readable plan.** Summary, flights, hotels, weather, itinerary and
  budget, with a jump bar to move between sections.
- **Sources you can check.** The hotel results list the real pages they drew on.
- **A composer first.** Type your request, or open the trip builder to fill in
  route, dates, travellers, budget and interests and let it write the prompt for you.
- **Honest waiting.** The planner answers once, when it is done. While you wait you
  see a live elapsed timer and a stop button. There are no invented stages or
  progress percentages.
- **Light and dark.** A beach-toned light theme and a mountain-toned dark theme.
- **Built for small screens.** Layout holds from 320px phones to wide desktops.
- **Take it with you.** Copy the plan, download it as Markdown, or print it.
- **Bring your own keys.** Set credentials in the settings drawer for the current
  browser session, or keep them in the server's `.env`.

## Quick start

**Requirements**

- Python 3.11
- [uv](https://docs.astral.sh/uv/)
- A PostgreSQL database. A free [Neon](https://neon.tech/) project works well.
- API keys, all with free tiers: [Groq](https://console.groq.com/),
  [Tavily](https://tavily.com/), [AviationStack](https://aviationstack.com/),
  [OpenWeather](https://openweathermap.org/api)

**Install**

```bash
uv sync
```

**Configure.** Create a `.env` file in the project root:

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
| `DATABASE_URL` | Yes | Stores conversation threads so follow-ups keep context |
| `TAVILY_API_KEY` | Yes | Hotel search |
| `AVIATIONSTACK_API_KEY` | Yes | Airport and airline lookups |
| `OPENWEATHER_API_KEY` | Yes | Weather and forecasts |
| `GROQ_MODEL` | No | Change the model without touching code |
| `HOST` | No | Bind address. Defaults to `127.0.0.1` |
| `PORT` | No | Port. Defaults to `8000` |
| `RELOAD` | No | Auto-reload in development. Set `false` in production |

`.env` is ignored by Git. Never commit real keys.

**Keys set in the browser** are checked against the real service, held in server
memory for that session only, and never sent back to the page. **Reset** in the
settings drawer drops them and falls back to the server's `.env`.

## Using Wayfind

**Describe the trip.** Type into the composer and press Enter. Anything
conversational works:

> Plan a 10 day Europe trip from India in April, mid-range budget

**Start from a suggestion.** The quick starts on the home screen fill the
composer so you can edit before you send.

**Use the trip builder.** Open the sliders button beside the composer. Only the
destination is required. Pick interests, then apply, and your request is written
into the composer, ready to send or edit.

**Refine.** After a plan arrives, use the refine chips or type your own change:
*"cheaper hotels near the beach"*, *"swap day 3 for something indoors"*.

**Start over.** **New trip** clears the conversation and begins a fresh thread.

## API

The frontend is vanilla HTML, CSS and JavaScript served by FastAPI. The same
endpoints are available to any client.

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/` | The app |
| `POST` | `/api/travel` | Plan or refine a trip |
| `GET` | `/api/config` | Which credentials are configured, and where each comes from. Never returns a secret |
| `POST` | `/api/config` | Set credentials for this browser session |
| `DELETE` | `/api/config` | Clear session credentials |
| `GET` | `/health` | Liveness and readiness |

```http
POST /api/travel
Content-Type: application/json

{ "message": "5 days in Lisbon in May", "thread_id": null }
```

The response includes `thread_id`, `answer` (the full plan in Markdown),
`flight_results`, `hotel_results`, `weather_results`, `itinerary` and
`llm_calls`. Send the returned `thread_id` back with the next message to continue
the same plan.

Status codes: `400` for an empty message, `428` when a required credential is
missing, `500` for a failed planning run.

## Project layout

```
app.py                  FastAPI app and routes
src/
  api/                  session handling and key validation
  clients/              external service clients and cache
  config/               settings and per-session credentials
  graph/                LangGraph agents and the runner
frontend/
  templates/index.html  the single page
  static/css/           styles and theme tokens
  static/js/            app logic and a small Markdown renderer
```

## Good to know

- **Prices are estimates.** Fares, hotel rates and costs come from language-model
  reasoning over search results. Confirm with the airline or hotel before you book.
- **Flights are not live inventory.** Wayfind suggests airports, airlines and
  typical durations. It does not search live schedules or fares, and free
  AviationStack plans do not include every endpoint.
- **Forecasts have limits.** Weather data covers current conditions and a short
  outlook. Dates far in the future are summarised from seasonal patterns.
- **Plans take time.** If you deploy behind a platform with a short request
  timeout, raise it. 30 to 90 seconds is normal.

## Troubleshooting

<details>
<summary><b>The page loads but planning fails</b></summary>

Check the status indicator in the top bar. *API unreachable* means the server has
stopped: restart it with `uv run python app.py`. Otherwise read the terminal
where it is running for the underlying error.
</details>

<details>
<summary><b>"No live API" is showing</b></summary>

The server is missing one or more required keys. Open settings and add them, or
set them in `.env` and restart.
</details>

<details>
<summary><b>An error says the model does not exist</b></summary>

Providers retire models over time. List the ones your key can use:

```bash
curl -s https://api.groq.com/openai/v1/models \
  -H "Authorization: Bearer $GROQ_API_KEY"
```

Set one of them as `GROQ_MODEL`.
</details>

<details>
<summary><b>An error mentions DATABASE_URL</b></summary>

Add a PostgreSQL connection string to `.env`, or paste it into settings.
</details>

<details>
<summary><b>The airport or airline section is thin</b></summary>

Some AviationStack endpoints are unavailable on the free plan. The plan is still
produced, with that section drawn from the model's own knowledge.
</details>

## Contributing

Contributions are welcome.

1. Fork the repository and create a branch: `git checkout -b feature/your-change`
2. Follow [Quick start](#quick-start) to run it locally
3. Keep each pull request focused on one change and match the surrounding style
4. Check the app works end to end before you open the pull request
5. Never commit `.env` or any API key

Found a bug? Open an issue with what you did, what you expected, what happened,
and any terminal output.

## Credits and license

Wayfind builds on [TravelBrain](https://github.com/KalyanM45/TravelBrain-Multi-Agent-AI-Travel-Planner)
by Kalyan M., released under the GPL-3.0. The interface, theming and
credential handling have been reworked. See [NOTICE](NOTICE) for details.

Fast inference by [Groq](https://groq.com/). Live data from
[Tavily](https://tavily.com/), [AviationStack](https://aviationstack.com/) and
[OpenWeather](https://openweathermap.org/).

Wayfind is licensed under the **GNU General Public License v3.0**. See
[LICENSE](LICENSE).