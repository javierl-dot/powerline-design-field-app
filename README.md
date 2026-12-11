# Powerline Design Field App

Field inspection app for power poles and underground line locates, for use on iPhone in the field.

## Power pole inspection
- Pole Number / ID, required for file naming (example P-10482)
- GPS coordinates auto-captured in decimal degrees, with manual adjust or refresh
- Assemblies callout, equipment, defects/condition, communications attachments and notes
- Pole size, class, and year; number of service attachments; guy quantity, guy wire size, and guy lead length; anchor quantity
- Transformer type (single-phase, two-phase, or three-phase transformer) and size/kVA when a transformer is present
- Photos in categories: Full Pole, Assembly, Transformer/Tag, Defect, Equipment, Communication
- Editing a pole number renames its photos to match the new pole number

## Underground line locates
- Ticket / Locate ID (example LOC-88392)
- General GPS coordinates in decimal degrees
- Utility types marked, locator / paint condition notes
- Photos of paint marks, flags, and landmarks

## Photo naming
- Poles: [PoleNumber]_[Category]_[Sequence].jpg - example 10482_Transformer_01.jpg
- Locates: [LocateID]_UG_[Sequence].jpg - example LOC88392_UG_01.jpg

## Export
- One Export Inspection action builds a ZIP with poles.csv, locates.csv, and a photos folder, ready to email/share.

## Notes
- Large, high-contrast controls for gloves and bright sunlight.
- This repository currently holds project documentation only; app code is not yet included.
