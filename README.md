# Powerline Design Field App

Field inspection app for power poles and underground line locates, built for
use on an iPhone in the field — large, high-contrast buttons for gloves and
bright sunlight.

This repository holds a **standalone copy** of the app as plain web code
(`index.html`, `styles.css`, `app.js`, `sw.js`, `manifest.webmanifest`,
`icon.svg`). No build step and no external libraries.

> **Standalone copy:** records and photos are stored in the browser on the
> device being used (IndexedDB + localStorage). This copy does **not** sync
> with any hosted version of the app, and clearing the browser's site data
> deletes its records — export often to back up.

## Run it

Serve these files from any static host over **https** (GPS and camera need a
secure page), for example GitHub Pages if this repository is made public or
Pages is enabled for it, or any other static web host. Then open the page in
Safari and use Share → Add to Home Screen.

After the first load with signal, the app shell is cached by the service
worker and works offline. Satellite map imagery still needs internet; the
plain plotted map is the offline fallback.

## What it does

### Power pole inspection
- Job Number set once on the first screen; it stays on every new pole until
  changed. Poles can be listed and exported by one job, all jobs, or no job.
- Pole Number, pole size / class / year, GPS in decimal degrees
  (auto-capture with refresh, or typed by hand).
- Assemblies callout, equipment, number of service attachments, transformer
  type (single-phase, two-phase, or three-phase transformer) and size/kVA,
  guy quantity / wire size / lead length, anchor quantity.
- Communications section identifying communication attachments, number of
  communication contacts, and communication notes.
- Defects checklist and notes, overall condition, status.
- Photos with Take photo or Camera roll (several at once), no categories.
  Editing a pole number renames its photos to match.

### Underground line locates
- Ticket / Locate ID, location description, general GPS in decimal degrees.
- Utilities marked, paint / flag condition, status, notes.
- Photos of paint marks, flags, and landmarks.

### Photo naming
- Poles: `[PoleNumber]_[Number].jpg` — example `10482_01.jpg`, `10482_02.jpg`
- Locates: `[LocateID]_UG_[Number].jpg` — example `LOC88392_UG_01.jpg`

### Export
One **Export & email inspection (ZIP)** button builds a ZIP ready to email
(share sheet on iPhone, download otherwise):

- `poles.csv` — one row per pole: pole/job number, size/class/year, decimal
  latitude/longitude, condition, assemblies, equipment, service attachments,
  guys and anchors, transformer type/size/details, communication attachments,
  communication contacts (qty), communication notes, defects, notes, status,
  photo files, last updated. A bare-fraction guy wire size is written with an
  inch mark (`3/8"`) so spreadsheets don't read it as a date.
- `locates.csv` — in the all-jobs export.
- `photos/` — every photo, named as above.
- `poles.kml` and `pole-map.html` when any exported pole has GPS.

A single-job export ZIP is named for that job and contains only that job's
poles.

### Map / Google Earth
**Build Map / KML** follows the same "Export which job?" scope and shows a map
preview with satellite imagery (Esri World Imagery; needs internet) and a
Satellite / Plain toggle — the plain plotted map works offline. Pins are
labeled by pole number, far-off pins are flagged **CHECK PIN**, and poles
without GPS are named as missing.

It produces a map ZIP (`poles.kmz`, `poles.kml`, `pole-map.html`, photos),
a **KMZ only (with photos)** file for Google Earth — tap a pin to see that
pole's details and pictures, no connecting line between pins — or the map
HTML on its own.

## Notes
- Drafts autosave on the device while typing.
- Deleting a pole asks to confirm, naming the pole and how many photos go
  with it.
- For very large exports that are too big to email, use Apple Mail Drop or a
  Drive link.
