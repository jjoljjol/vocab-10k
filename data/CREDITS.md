# Data credits — Vocab 10K

The 10,000 entries in `data/` are made of two parts.

## 1. Word decks (7,600 entries, decks d01–d08)

Derived from the open **en-ko-core** word pack by studiojin-dev
(https://github.com/studiojin-dev/dasi-public), which is published under
**CC BY-SA 4.0**. We selected 7,600 headwords by frequency, level and exam track,
kept the Korean glosses, parts of speech and example pairs, and re-packed them into
eight decks. Headword IDs of the source pack were used only to keep frequency order.

The source pack itself is built from:

- **Tatoeba** English and Korean sentences and links — CC BY 2.0 FR
  (https://tatoeba.org). Every example sentence is attributed per sentence in
  `data/credits.tsv` (`targetUrl` / `targetUser` for the English sentence,
  `sourceUrl` / `sourceUser` for the Korean one).
- **Korean Wiktionary** English entries, via kaikki.org wiktextract — CC BY-SA 4.0
  (https://ko.wiktionary.org, https://kaikki.org/kowiktionary/).
- **New General Service List / TOEIC Service List / Business Service List /
  New Academic Word List** — Browne, C., Culligan, B. & Phillips, J. — CC BY-SA 4.0
  (https://www.newgeneralservicelist.com) — used for track selection.
- **CEFR-J Vocabulary Profile 1.5** — Tono Lab, Tokyo University of Foreign Studies —
  citation required (https://www.cefr-j.org).
- **Octanove Vocabulary Profile C1/C2** — CC BY-SA 4.0.
- **FrequencyWords en_50k** (hermitdave, OpenSubtitles 2018) — CC BY-SA 4.0 —
  frequency order.

Some glosses in the source pack were drafted or reviewed with language models and
marked there (`tags: llm-gloss`). We did not change the meaning of any entry.

## 2. Idiom and pattern decks (2,400 entries, decks d09–d12)

Written for this app (`sources/idioms/*.tsv`, `sources/patterns/*.tsv`): Korean
meanings, English examples and Korean translations are original work by Vocab 10K.
They are released under **CC BY-SA 4.0** as well.

## Licence of the data

The combined dataset in `data/` is distributed under
**Creative Commons Attribution-ShareAlike 4.0 International (CC BY-SA 4.0)**,
because it contains CC BY-SA material. The application code (HTML, CSS, JS) is MIT
licensed — see `LICENSE`.

If you reuse the data, keep this file, `data/credits.tsv`, and the links above.
