FROM joseluisq/static-web-server:2.44.3-alpine

# Copy the static website (chown for the image's rootless `sws` user)
# Use the .dockerignore file to control what ends up inside the image!
COPY --chown=sws:sws public/ /public

# Serve the site with SPA fallback: requests for paths that don't exist
# (e.g. /sessions) get index.html served with a 200 status code.
EXPOSE 3000
CMD ["static-web-server", "--host", "0.0.0.0", "--port", "3000", "--root", "/public", "--page-fallback", "/public/index.html"]
