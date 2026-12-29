# The tag has to match @playwright/test in package.json: the browsers belong to one version.
FROM mcr.microsoft.com/playwright:v1.66.1-noble

WORKDIR /work
RUN npm init -y >/dev/null \
  && npm pkg set type=module \
  && npm install --no-audit --no-fund @playwright/test@1.66.1
COPY runtime ./runtime
# The generated test is mounted here, next to the runtime it imports from.
RUN mkdir -p in out
CMD ["node_modules/.bin/playwright", "test", "--config", "runtime/playwright.config.ts"]
