# syntax=docker/dockerfile:1.7

# ---------------------------------------------------------------------------
# Builder: install locked dependencies into /app/.venv
# ---------------------------------------------------------------------------
FROM python:3.11-slim-bookworm AS builder

COPY --from=ghcr.io/astral-sh/uv:0.9.17 /uv /uvx /bin/

ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never

WORKDIR /app

# Only the dependency files are copied here, so this layer is cached until
# the dependencies change.
COPY pyproject.toml uv.lock ./

RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --frozen --no-install-project --no-dev


# ---------------------------------------------------------------------------
# Runtime
# ---------------------------------------------------------------------------
FROM python:3.11-slim-bookworm AS runtime

COPY --from=ghcr.io/astral-sh/uv:0.9.17 /uv /uvx /bin/

# curl is used by the healthcheck.
RUN apt-get update \
    && apt-get install -y --no-install-recommends curl \
    && rm -rf /var/lib/apt/lists/*

# Run as a non-root user.
RUN groupadd --system --gid 1001 wayfind \
    && useradd --system --uid 1001 --gid wayfind --create-home wayfind

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PATH="/app/.venv/bin:/home/wayfind/.local/bin:$PATH" \
    VIRTUAL_ENV=/app/.venv \
    UV_CACHE_DIR=/home/wayfind/.cache/uv \
    UV_TOOL_DIR=/home/wayfind/.local/share/uv/tools \
    PORT=8000

WORKDIR /app

COPY --from=builder --chown=wayfind:wayfind /app/.venv /app/.venv

USER wayfind

# The flight agent launches the AviationStack MCP server with `uvx`.
# Installing it at build time avoids a download on the first request.
# mcp<2 matches src/mcp_servers/config.py. The tool needs Python 3.13, which
# uv provisions for the tool environment only; the app still runs on 3.11.
# If the install fails the build continues and uvx fetches it at runtime.
RUN uv tool install --with "mcp<2" aviationstack-mcp \
    || echo "WARNING: aviationstack-mcp not pre-installed; uvx will fetch it on first use"

COPY --chown=wayfind:wayfind app.py ./
COPY --chown=wayfind:wayfind src/ ./src/
COPY --chown=wayfind:wayfind frontend/ ./frontend/

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
    CMD curl --fail --silent "http://127.0.0.1:${PORT}/health" || exit 1

# Bind 0.0.0.0 so the container is reachable. PORT is set by the host
# (Render injects its own) and defaults to 8000.
CMD ["sh", "-c", "exec uvicorn app:app --host 0.0.0.0 --port ${PORT}"]