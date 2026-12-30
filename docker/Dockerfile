# Stage 1: build web static files
FROM node:24-alpine AS web-build
WORKDIR /build
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

# Stage 2: backend runtime
FROM python:3.12-slim
COPY --from=ghcr.io/astral-sh/uv:0.14.0 /uv /usr/local/bin/uv
ENV UV_PYTHON_DOWNLOADS=never
WORKDIR /srv

# deps first (layer cache), project second
COPY backend/pyproject.toml backend/uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
COPY backend/alembic.ini ./
COPY backend/app ./app
COPY docker/entrypoint.sh ./entrypoint.sh
RUN uv sync --frozen --no-dev

COPY --from=web-build /build/dist ./web-dist

COPY data/recipes ./data/recipes
COPY LICENSE THIRD_PARTY_NOTICES.md ./

ENV RECIPES_FILE=/srv/data/recipes/recipes-v2.json

ENV DATA_DIR=/data
ENV STATIC_DIR=/srv/web-dist
EXPOSE 8000

# Call /api/health with stdlib urllib (no curl needed): 200 exits 0; a 503 or a failed connection raises, so non-zero.
# start-period covers the entrypoint's alembic migration and uvicorn startup.
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/health', timeout=4)"

CMD ["./entrypoint.sh"]
