# cramja.github.io

Personal site hosted at [spehl.net](https://spehl.net), built with Jekyll 4 and deployed via GitHub Actions.

## Local Development

```sh
bundle install
bundle exec jekyll serve --livereload
```

Or using a Ruby 3.3 container (matches GitHub Actions):

```sh
podman run --rm -it \
  -v "$PWD:/srv/jekyll:Z" \
  -v jekyll-gems:/usr/local/bundle \
  -w /srv/jekyll \
  -p 4000:4000 \
  ruby:3.3 \
  bash -c "bundle install && bundle exec jekyll serve --host 0.0.0.0 --livereload"
```
