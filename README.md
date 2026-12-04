# Immich automatic Person -> Album

Automatically add people (faces) to an album and keep that album up-to-date. You can then share that automatic person-album 
with another user (for example, a shared album of your children).

You can arbitrarily add any face/person to any album. So you could make a "Family" album which contains all your family 
members and is automatically updated.

Each album can match people with `AND` logic (for example, only photos with both of your children together) or `OR`
logic (photos with any of them). You can also exclude people, or only allow photos with nobody else in them.

You can use API keys from any number of Immich users, so the one Docker container can handle doing automatic
albums for all your users.

**Requires Immich v3.2 or later.** If you are on an older Immich server, use the original project's image `alangrainger/immich-person-to-album:1.0.2`.

## Setup

Take a copy of the [docker-compose.yml](https://github.com/Amantux/immich-person-to-album/blob/main/docker-compose.yml) file.

```yaml
services:
  immich-person-to-album:
    image: ghcr.io/amantux/immich-person-to-album:latest
    container_name: immich-person-to-album
    restart: always
    volumes:
      - ./data:/data
```

The `volumes` entry mounts the `data` directory into the container at `/data` as a read-write directory volume, rather than bind-mounting a single `config.json` file into `/data/config.json`.

The app reads its config from `/data/config.json`, and creates it from `/data/config.json.example` when the mounted data directory has none yet.

When the app saves a new config, it atomically rewrites `/data/config.json` by writing a temporary file inside `/data` and renaming it over `/data/config.json`. Renaming inside a directory mount is supported, so this does not hit `EBUSY` (a rename onto a single-file bind mount would).

The `CONFIG` environment variable overrides the config file entirely, so the file is not read at all when it is set, and it must not be set when the UI is meant to manage the config.

The config is currently read once, in the app constructor at startup, so when the UI saves a new config a restart is required until the loader re-reads the config per run. Re-reading the config per run is a documented follow-up, and is out of scope.

There are two methods for specifying the config options:

### Configure via `config.json` file

1. Next to your `docker-compose.yml` file, put a copy of [config.json](https://github.com/Amantux/immich-person-to-album/blob/main/data/config.json.example) into the mounted data directory as `config.json` (for example, `./data/config.json`).
2. Edit the `config.json` file as required.
3. Restart the `immich-person-to-album` container so that it reads the new config.

### ...or via Inline configuration

Alternatively, you can add the configuration inline in your `docker-compose.yml` file instead of the `volumes` section, like this:

```yaml
    environment:
      CONFIG: |
        {
          "immichServer": "http://192.168.0.20:2283",
          "schedule": "*/30 * * * *",
          "users": [
            {
              "apiKey": "XXXXXXXXXX",       # Immich user's API key (read-only access)
              "personLinks": [
                {
                  "description": "Joe and Anna together",
                  "albumId": "ZZZZZZZZZZ",                    # Shared album ID
                  "personIds": ["YYYYYYYYYY", "WWWWWWWWWW"],  # Joe's and Anna's person IDs
                  "logic": "AND",
                  "noOtherPeople": true
                }
              ]
            }
          ]
        }
```

### Add the service to an existing Immich compose file

If you run Immich with its standard `docker-compose.yml`, add this service under the existing `services:` key, next to `immich-server`:

```yaml
services:
  # ... your existing Immich services (immich-server, redis, database, etc.) ...

  immich-person-to-album:
    image: ghcr.io/amantux/immich-person-to-album:latest
    container_name: immich-person-to-album
    restart: always
    depends_on:
      immich-server:
        condition: service_healthy
    volumes:
      - ./person-to-album-data:/data
```

Then:

1. Create a `person-to-album-data` directory next to your compose file.
2. Put a `config.json` in it, based on [config.json.example](https://github.com/Amantux/immich-person-to-album/blob/main/data/config.json.example). Set `immichServer` to the Immich service name and its internal port:

   ```json
   "immichServer": "http://immich-server:2283"
   ```

3. Start it and check the log:

   ```bash
   docker compose up -d immich-person-to-album
   docker compose logs -f immich-person-to-album
   ```

Services in the same compose file share a network, so no `networks:` entry is needed.

The web UI listens on port 3000 and has no login. To use it, add `ports: ["127.0.0.1:3000:3000"]` to the service, which makes it reachable only from the Docker host. To save changes from the UI, the container user (UID 1000) needs write access to `person-to-album-data`.

#### Using a separate compose file

To keep this service in its own compose file, join Immich's network instead. Immich's standard compose project is named `immich`, so its default network is `immich_default`:

```yaml
services:
  immich-person-to-album:
    image: ghcr.io/amantux/immich-person-to-album:latest
    restart: always
    networks:
      - immich
    volumes:
      - ./data:/data

networks:
  immich:
    name: immich_default
    external: true
```

Use `http://immich-server:2283` as `immichServer` here too.

### Config overrides

- The `CONFIG` environment variable overrides the config file entirely, so the file is not read at all when it is set. **Do not set `CONFIG` when the UI manages the config.**
- The config is read once, when the app is constructed at startup, so changes need a restart of the container to take effect.

### Person link options

| Field | Required | Default | Meaning |
|---|---|---|---|
| `albumId` | Yes | | The album to add photos to. |
| `personIds` | Yes | | A list of one or more person IDs. |
| `logic` | With 2+ people | | `AND` needs every person in the photo. `OR` needs at least one of them. Required when `personIds` has more than one person. |
| `excludePersonIds` | No | `[]` | Photos containing any of these people are not added. |
| `noOtherPeople` | No | `false` | When `true`, photos containing anyone not in `personIds` are not added. |
| `removeUnmatched` | No | `false` | When `true`, photos that no longer match are removed from the album. See below. |
| `description` | No | | Text shown in the log. |

- The old single `personId` field still works.
- You can point two links at the same album to combine different rules.
- `noOtherPeople` only counts faces that have been assigned to a person. Unnamed faces and hidden people do not block a photo.
- Photos are only ever added to an album, never removed, unless you set `removeUnmatched`.

### Removing photos that no longer match

Set `"removeUnmatched": true` on a link to keep its album in sync. This is useful after you fix a wrongly tagged face.

- The API key also needs the `albumAsset.delete` and `user.read` permissions. `user.read` is used to find out which
  user the API key belongs to, so that photos added to the album by other users are left alone.
- **Any of your photos in the album that do not match the link are removed, including photos you added by hand.**
  Comments and likes on a removed photo may be lost.
- Photos that other users added to a shared album are never removed.
- If several links point at the same album, a photo is removed only when it matches none of them.
- If a person ID in the album's links has no photos at all (for example, after you merge two people), nothing is
  removed and a warning is logged. Fix the person ID in your config.
- Photos that only fail the `noOtherPeople` check are not removed.

### Create an API key

1. Open Immich on desktop
2. Click on your profile picture
3. Click **Account Settings**
4. Go to API Keys
5. Click **New API Key**
6. Give it a name
7. Add the permissions of `asset.read` and `albumAsset.create` (plus `albumAsset.delete` and `user.read` if you use `removeUnmatched`)
8. Click **Create**
9. Copy the new API key and put it in your config file 

### Get your person and album IDs

Person IDs: 

- Immich → Explore → People → Click person → Copy ID from URL
- Example URL: http://your-server/people/f3437c84-83f9-4e84-9640-0dcd12efd08e
- Person ID: f3437c84-83f9-4e84-9640-0dcd12efd08e

Album IDs:

- Immich → Albums → Click album → Copy ID from URL
- Example URL: http://your-server/albums/ff85e8c5-32e6-49e0-a0ad-e4dd7ef66bce
- Album ID: ff85e8c5-32e6-49e0-a0ad-e4dd7ef66bce

## Troubleshooting

Make sure you can access your Immich API from inside the `immich-person-to-album` container. Run this command from outside the container, making sure to replace the address with your Immich server address:

```bash
docker exec immich-person-to-album sh -c "wget -qO- http://192.168.0.20:2283/api/server/ping"
```

It will return `{"res":"pong"}` if Immich is accessible to the `immich-person-to-album` container.

## Acknowledgements

Thanks to https://github.com/ajb3932/immich-partner-sharing for the idea and for some of the readme text.

The only reason for making this project is that at time of release, the above project [hadn't been updated](https://github.com/ajb3932/immich-partner-sharing/issues/4) to support Immich 2.x.
