# Font licences

Cue serves every font itself, so a build never calls Google and no page asks Google's servers for a font. All of them come from Google Fonts and are licensed under the **SIL Open Font License 1.1** (full text in `OFL.txt` next to this file; also at https://openfontlicense.org). The OFL allows bundling and redistributing the fonts with software, including commercial software, as long as the fonts are not sold on their own, the copyright and licence go with them, and a modified font does not use a Reserved Font Name.

## App fonts (`app/fonts/`, loaded with `next/font/local`)

| Font | File | Copyright | Reserved name |
|---|---|---|---|
| Fraunces (variable: opsz, wght, SOFT, WONK) | `fraunces-variable.woff2` | Copyright 2018 The Fraunces Project Authors (https://github.com/undercasetype/Fraunces) | none |
| Figtree (variable, wght) | `figtree-variable.woff2` | Copyright 2022 The Figtree Project Authors (https://github.com/erikdkennedy/figtree) | none |
| Inter (variable, wght) | `inter-variable.woff2` | Copyright 2020 The Inter Project Authors (https://github.com/rsms/inter) | none |
| IBM Plex Mono 400, 500 | `ibm-plex-mono-400.woff2`, `ibm-plex-mono-500.woff2` | Copyright 2017 IBM Corp. | "Plex" |
| Funnel Display (variable, wght) | `funnel-display-variable.woff2` | Copyright 2024 The Funnel Project Authors (https://github.com/Dicotype/Funnel) | none |
| Funnel Sans (variable, wght) | `funnel-sans-variable.woff2` | Copyright 2024 The Funnel Project Authors (https://github.com/Dicotype/Funnel) | none |

Made from the fonts Google Fonts publishes for download (fonts.google.com, same versions it served to `next/font/google`: Fraunces v40, Figtree v9, Inter v21, IBM Plex Mono v23, Funnel v3). IBM Plex Mono is Google's file unchanged, only packed as WOFF2 (its Reserved Font Name means it must not be altered). The others keep the characters Google served for them (every subset it offered: latin, latin-ext and, where the family has them, vietnamese, cyrillic, greek) and Inter has its optical-size axis fixed at the default, as Google served it; fonts without a Reserved Font Name may be changed this way.

## Brand and caption fonts (`public/fonts/`, plain stylesheets)

`public/fonts/brand/brand.css` (the fonts a brand kit or text layer can pick, `lib/stage/brand.ts FONTS`) and `public/fonts/noto/noto.css` (captions in Devanagari and Japanese) are Google Fonts' own stylesheets with Google's own WOFF2 files and unicode ranges, unchanged, saved here.

| Font | Copyright | Reserved name |
|---|---|---|
| Inter | Copyright 2020 The Inter Project Authors (https://github.com/rsms/inter) | none |
| Manrope | Copyright 2018 The Manrope Project Authors (https://github.com/googlefonts/manrope) | none |
| Space Grotesk | Copyright 2020 The Space Grotesk Project Authors (https://github.com/floriankarsten/space-grotesk) | none |
| Poppins | Copyright 2020 The Poppins Project Authors (https://github.com/itfoundry/Poppins) | none |
| Montserrat | Copyright 2024 The Montserrat.Git Project Authors (https://github.com/JulietaUla/Montserrat.git) | none |
| Oswald | Copyright 2016 The Oswald Project Authors (https://github.com/googlefonts/OswaldFont) | none |
| Bebas Neue | Copyright 2010 by Dharma Type | none |
| Playfair Display | Copyright 2017 The Playfair Display Project Authors (https://github.com/clauseggers/Playfair-Display) | "Playfair Display" |
| DM Serif Display | Copyright 2014-2018 Adobe (http://www.adobe.com/); Copyright 2019 Google LLC | "Source" |
| Merriweather | Copyright 2020 The Merriweather Project Authors (https://github.com/EbenSorkin/Merriweather4) | "Merriweather" |
| Noto Sans Devanagari | Copyright 2022 The Noto Project Authors (https://github.com/notofonts/devanagari) | none |
| Noto Sans JP | Copyright 2014-2021 Adobe (http://www.adobe.com/) | "Source" |

## Adding or updating a font

Download it from Google Fonts (fonts.google.com, "Get font", or its CSS API with a current browser's user agent), keep the file unchanged when the font has a Reserved Font Name, add a row here, and keep `OFL.txt` (or the font's own licence if it is not OFL).
