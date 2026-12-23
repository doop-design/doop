# S3 with Docker Compose

By default Doop writes images, fonts and other assets to `/app/data/assets`. The optional
`docker-compose.s3.yml` switches reads and writes to one private bucket. Postgres still holds
the asset records and canvas data. URLs such as `/a/<id>.woff2` stay on Doop's origin.

**Already have uploads?** [Copy them first](#move-existing-uploads). Switching storage doesn't
move files or fall back to disk. Recreating a container can delete files stored inside it.

## Configure the bucket

Create a private, empty bucket dedicated to this installation. Give Doop an access key with
permission to read, write and delete objects in that bucket. Keep public access disabled.
Doop serves the bytes itself by default, so browsers don't need bucket access or a CORS rule.

Supply these variables to Compose from your deployment's secret manager. Keep the same
`BETTER_AUTH_SECRET` and other settings across deployments. Don't commit credentials or share
rendered Compose configuration or container inspections, which can expose them.

| Compose variable            | Value                                                                                             |
| --------------------------- | ------------------------------------------------------------------------------------------------- |
| `DOOP_S3_BUCKET`            | Bucket name without a URL or prefix                                                               |
| `DOOP_S3_REGION`            | Bucket region, e.g. `us-west-2` for AWS or `auto` for R2                                          |
| `DOOP_S3_ACCESS_KEY_ID`     | Access key ID                                                                                     |
| `DOOP_S3_SECRET_ACCESS_KEY` | Secret access key                                                                                 |
| `DOOP_S3_ENDPOINT`          | Leave unset for AWS. For another provider, use its HTTPS S3 API endpoint without the bucket name. |

Use both files for every deployment. Omitting the S3 override switches back to disk.
If you use other overrides (for example, a data volume), include them explicitly with
`-f` in all commands below, including rollback. Keep the same Compose project name.

```sh
docker compose -f docker-compose.yml -f docker-compose.s3.yml config --quiet
docker compose -f docker-compose.yml -f docker-compose.s3.yml up -d
```

Compose rejects missing or empty required values. It doesn't check connectivity or permissions.
Upload an image and a font, check that both objects appear in the bucket and fetch both URLs
without a browser cache. Repeat after recreating the app with both files.

## Move existing uploads

1. Block traffic and stop the app with its current configuration. Back up Postgres and the
   asset files together. Keep the same database volume throughout.
   Copy from the old container **before** running `up`, `down` or removing it, even if you
   have a volume. Use a new, private backup directory outside the checkout.

   ```sh
   docker compose stop doop &&
     backup=$(mktemp -d) &&
     docker compose cp doop:/app/data/assets/. "${backup:?}/"
   ```

2. Use your provider's transfer tool to copy the **contents** of the backup to the bucket root.
   Preserve every relative path, including subdirectories such as `thumb/`. A file named
   `abc.png` must have the key `abc.png`, not `assets/abc.png`. Compare object counts and
   checksums against the backup before proceeding. Keep a durable copy of the backup.
3. Start with both files as above. Verify old image and font URLs against the backup and
   test fresh uploads before reopening traffic.

## Roll back to disk

Block traffic, stop the app and prepare a fresh download directory.

```sh
docker compose -f docker-compose.yml -f docker-compose.s3.yml stop doop &&
  restore=$(mktemp -d) &&
  mkdir "${restore:?}/assets"
```

Back up Postgres and download the current bucket contents into `"$restore/assets/"`,
preserving keys and verifying checksums. The original disk backup alone misses uploads
made since the switch. Keep the bucket intact.

Recreate the app without the S3 override. Restore the files before starting it.
Use a persistent mount at `/app/data` to keep them across later replacements.

```sh
test -d "${restore:?}/assets" &&
  docker compose -f docker-compose.yml up --no-start --no-deps --force-recreate doop &&
  docker compose -f docker-compose.yml cp "$restore/." doop:/app/data &&
  docker compose -f docker-compose.yml start doop
```

Check both old and recent URLs before reopening traffic. Never remove the database volume.
