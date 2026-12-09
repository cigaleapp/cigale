FROM busybox:1.38

# Create a non-root user to own the files and run our server
RUN adduser -D static
USER static
WORKDIR /home/static

# Copy the static website
# Use the .dockerignore file to control what ends up inside the image!
COPY public/ .

# Serve index.html for not-found requests (SPA routing)
RUN printf 'E404:/index.html\n' > httpd.conf

# Run BusyBox httpd
CMD ["busybox", "httpd", "-f", "-v", "-p", "3000", "-c", "httpd.conf"]
