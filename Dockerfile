# The website: Django (/api, /admin) serving the built game page at / — one origin, so session
# cookies just work. Used by the Railway "web" service (docs/DEPLOY_RAILWAY.md).

# 1. Build the page. VITE_* values are baked into the public JS, so only pass public ones.
FROM node:22-slim AS frontend
WORKDIR /app
COPY package.json package-lock.json ./
COPY physics/package.json physics/
COPY chain/package.json chain/
COPY frontend/package.json frontend/
COPY physics-service/package.json physics-service/
COPY scripts/package.json scripts/
RUN npm ci
COPY physics physics
COPY chain chain
COPY frontend frontend
ARG VITE_PACHINKO_DEPLOYMENT=""
ENV VITE_PACHINKO_DEPLOYMENT=$VITE_PACHINKO_DEPLOYMENT
RUN npm run build -w frontend

# 2. Django + the built page.
FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app/backend
COPY backend/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/ .
COPY --from=frontend /app/frontend/dist /app/frontend/dist
RUN DJANGO_SECRET_KEY=collectstatic-only python manage.py collectstatic --noinput
EXPOSE 8000
CMD ["sh", "-c", "python manage.py migrate --noinput && exec gunicorn config.wsgi --bind 0.0.0.0:${PORT:-8000} --workers 2 --access-logfile -"]
