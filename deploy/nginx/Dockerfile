FROM nginx:alpine

RUN apk add --no-cache openssl gettext

COPY nginx.intranet.conf.template /etc/nginx/templates/nginx.intranet.conf.template
COPY nginx.internet.conf.template /etc/nginx/templates/nginx.internet.conf.template

CMD ["/bin/sh", "-c", "mkdir -p /etc/nginx/certs && if [ ! -f /etc/nginx/certs/server.crt ]; then openssl req -x509 -nodes -days 365 -newkey rsa:2048 -keyout /etc/nginx/certs/server.key -out /etc/nginx/certs/server.crt -subj '/CN=localhost'; fi && export AUTH_UPSTREAM_URL=${AUTH_UPSTREAM_URL:-http://mock-ecosistema:4000} && TEMPLATE_FILE=${NGINX_TEMPLATE:-/etc/nginx/templates/nginx.internet.conf.template} && envsubst '${HTTPS_PORT} ${AUTH_UPSTREAM_URL}' < \"$TEMPLATE_FILE\" > /etc/nginx/nginx.conf && exec nginx -g 'daemon off;'"]