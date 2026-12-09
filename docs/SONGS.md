# Songs: how music gets into Beryl

People can add a song to a Channels post or a status. The songs come only from Beryl's own library, and only the owner adds to it. Nobody can upload music through the app.

## The rule

**Only music Beryl has the right to use goes in.** That means the rights to both the recording and the song itself (the composition), for this use: short clips played with user posts and statuses, worldwide, in an app. A song you bought, streamed, downloaded or found "free on the internet" is not licensed for this. If you're not sure, leave it out and ask a lawyer (see the checklist, Part 1 section 4).

Good sources:
- Music you made yourself, or commissioned under a written contract that gives Beryl the rights.
- A licence from the rights holders (label and publisher), or from a production music library whose licence covers apps and user content.
- Creative Commons music whose licence allows this use. Note: "NC" (non-commercial) and "ND" (no derivatives) licences usually don't fit. Put the required attribution in `limits`.
- Public domain recordings of public domain works (both must be public domain).

Keep the proof (contract, invoice, licence page) somewhere safe. The library keeps a record of it for every song, but not the document itself.

## Adding songs

1. Make a folder with the audio files (`.mp3`, `.m4a`, `.aac`, `.wav` or `.ogg`, up to 30 MB, at least 15 seconds long), optional cover images (`.jpg`, `.png` or `.webp`, up to 5 MB), and a `songs.json` manifest:

```json
{
  "songs": [
    {
      "title": "Harbour Lights",
      "artist": "Kemi Lawal",
      "audio": "harbour-lights.mp3",
      "cover": "harbour-lights.jpg",
      "licence": {
        "type": "commissioned",
        "source": "Kemi Lawal (independent artist)",
        "reference": "Music services agreement BRL-2026-014",
        "grantedBy": "Kemi Lawal",
        "grantedAt": "2026-10-01",
        "limits": "none"
      }
    }
  ]
}
```

2. Check it without changing anything:

```
npm run songs:import -- path/to/folder --dry-run
```

3. Import:

```
npm run songs:import -- path/to/folder
```

It uses the database and Cloudinary from `.env.local`, uploads each song and cover to Cloudinary (`beryl/songs/`), and prints one line per song: `IMPORTED`, `SKIPPED` (already in the library, same title and artist) or `REJECTED` with the reason. The command exits with an error code if anything was rejected. Save the output with your licence records.

### Licence fields (all required)

| Field | What to write |
|---|---|
| `type` | `owned`, `licensed`, `commissioned`, `creative_commons` or `public_domain` |
| `source` | Where it came from: the label, library, artist or website |
| `reference` | The proof: contract or licence number, invoice number, or the licence URL |
| `grantedBy` | Who granted the rights (a person or a company) |
| `grantedAt` | The date of the licence, like `2026-10-01` |
| `limits` | Any limits: an end date, territories, attribution text. Write `none` if there are none |

A song with any of these missing, or with an unknown `type`, is **rejected** and not uploaded.

## The short way: songs:seed

For songs where a licence name and a link say it all (your own music, a CC licence, a library's licence page), use a `seed.json` instead of `songs.json`. Put it in the folder with the audio and optional covers:

```json
{
  "songs": [
    {
      "title": "Harbour Lights",
      "artist": "Kemi Lawal",
      "licenceName": "CC BY 4.0",
      "licenceLink": "https://example.com/harbour-lights/licence",
      "audio": "harbour-lights.mp3",
      "cover": "harbour-lights.jpg"
    }
  ]
}
```

```
npm run songs:seed -- path/to/folder --dry-run   # check only
npm run songs:seed -- path/to/folder             # upload and add
```

- `title`, `artist`, `licenceName`, `licenceLink` and `audio` are required. A song without its licence name or link is **refused** (`REFUSED`) and nothing of it is uploaded. `cover` is optional.
- The full licence record is filled in for you: the type comes from the licence name ("Original, owned by …" is `owned`, "CC BY …" or "Creative Commons …" is `creative_commons`, "Public domain" or "CC0" is `public_domain`, "Commissioned …" is `commissioned`, anything else `licensed`), the source is the licence name, the reference is the link, "granted by" is the owner named after "owned by" (or the artist), the date is today and the limits are `none`. To set any of these yourself, add `licenceType`, `grantedBy`, `grantedAt` or `limits` to the entry. Put a CC licence's attribution text in `limits`.
- After that it runs exactly like `songs:import`: the same file checks, the same 15 second minimum, and songs already in the library (same title and artist) are skipped, so running it twice is safe.

### The original loops

Beryl ships ten short original instrumental loops, two for each mood (calm, upbeat, lo-fi, Afro-style beat, acoustic-style), made entirely in code and owned by Avidevstudios (record: [docs/licenses/beryl-original-loops.md](licenses/beryl-original-loops.md)). To add them to the library:

```
npm run songs:make-loops -- .songs/beryl-originals   # writes 10 WAVs, 10 covers and seed.json
npm run songs:seed -- .songs/beryl-originals
```

`.songs/` is git-ignored: the files live in Cloudinary once seeded. Songs are one library for everyone, so the demo accounts get them too.

## Turning a song off

If a licence ends, is withdrawn, or is in doubt, turn the song off at once:

```
npm run songs:status                       # lists every song with its id
npm run songs:status -- <songId> disabled  # turn it off
npm run songs:status -- <songId> active    # turn it back on
```

A disabled song leaves the picker and stops playing everywhere straight away. Posts and statuses that used it play their original sound. The song's file stays in Cloudinary until you delete it there.

## What people can do with songs

- Pick a song in the Channels post composer or the Status composer, choose which 15 to 60 seconds play, and set the song and original sound volumes.
- The clip plays with the post. Nothing is re-encoded: the video file is never changed, and the song is mixed in the player.
- Each song has a page listing the posts that use it.
- Nobody can download songs from Beryl through the app, and licence details never leave the server.
