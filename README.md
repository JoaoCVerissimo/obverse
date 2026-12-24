# Obverse

Take a photo of the front and back of a coin. Obverse tells you which coin it is, what condition it is in, what it is made of and what it is worth, and shows where every number comes from.

It runs on your own computer. Your photos and collection stay there, except that the photos are sent to Claude to be examined.

## Start

You need Node 22.13 or newer, [pnpm](https://pnpm.io), and Claude Code signed in (or a Claude API key).

```sh
pnpm install
pnpm start
```

Then open <http://localhost:4747>. To take the photos with your phone, open **Settings** and choose **Connect a phone**.

## On your phone

Obverse still runs on your computer. The phone takes the photos and shows the result, and both must be on the same Wi-Fi.

- **In any phone's browser:** scan the code that **Connect a phone** shows. It works for 2 hours.
- **With the Android app:** tick **Keep my phone connected**, then scan the code in the app. From then on you only open the app. It needs Android 10 or newer.

To build the app, open the `android` folder in [Android Studio](https://developer.android.com/studio) and run it on your phone. Without Android Studio, with Java 17 or newer and the Android SDK:

```sh
cd android
./gradlew installRelease
```

The connection between the two is not encrypted, so use it only on a Wi-Fi you trust.

If your router gives your computer a new address, the phone cannot find it. **Settings** then offers a new code to scan. Many routers can reserve an address for a computer, which prevents this.

## How it works

1. **Identify and grade.** A Claude agent looks at both photos, zooms in on dates, mint marks and worn areas, and searches the catalogue. It returns the coin, its specifications and a grade with the lowest and highest grade the photos allow.
2. **Price.** Ordinary code works out the price. The agent is never asked what a coin is worth, because a model will always give a confident number.

The price uses the first of these that has enough data:

| Source | Needs |
| --- | --- |
| Sales in the last 12 months, in about the same grade | 3 or more sales |
| The Numista estimate for that grade and year | a Numista key |
| Sales up to 5 years old, or recent sales without a grade | |
| Older sales with no grade or no date, then price guides | |
| Sales in clearly better or worse condition, unless coins as good as yours are for sale for less, or only worse coins sold and there are asking prices | |
| Asking prices | |
| The value of the metal today | a silver, gold, platinum or palladium coin |
| The face value | a euro coin |

A coin is never valued below its metal, and a euro coin never below its face value. When only the weaker sources are left, it is never valued above what better coins sold for, and a price guide never counts for more than what coins as good as yours are offered at. Without a Numista key, a second agent searches the web for sales. A price it reports counts only if both the page address and the amount appear in what it actually read. Anything else is dropped, and the report says how many were.

If the grade is wrong, click the right one in the report and the price follows. With a Numista key you can choose another year or coin the same way. Without one, choose **Examine again** and say what you know, such as the weight or the right year.

Many commemoratives exist twice with the same design: an ordinary coin in base metal and a proof in silver or gold. The report says which one it sees, and prices of one are never used for the other.

## Keys

Both are set in **Settings**. They are saved in `data/settings.json`, which only your user account can read, and are never sent back to the browser.

- **Claude.** By default Obverse uses the Claude Code login on this computer, so it counts towards your plan. That is for your own use only: Anthropic does not allow an app to offer its users a claude.ai login. Anyone else who runs Obverse needs their own login or a key from the [Claude Console](https://platform.claude.com/keys/api-keys).
- **Numista.** A [free key](https://en.numista.com/api/index.php) allows 2,000 requests a month, about 150 coins. It gives the exact year and mint, prices by grade and dated auction sales, and makes each coin faster to price.

`OBVERSE_ANTHROPIC_KEY`, `NUMISTA_API_KEY`, `OBVERSE_MODEL` and `PORT` can be set in the environment instead.

## Limits

- A grade from photos is an estimate. Lustre, hairlines and cleaning are hard to see in a picture, which is why the report gives a range.
- Photos cannot prove that a coin is genuine. The report lists what to check by hand. Have a valuable coin seen by a professional.
- The price is what similar coins sold for, not an offer. Dealers usually pay less.

## Numista's licence

Numista's terms allow an app to keep catalogue numbers, but not to store or cache its other data. Obverse saves only the number of the type and the issue, and fetches the rest each time you open a coin. If you change this code, keep it that way.

## Development

```sh
pnpm dev                     # reloads as you edit
pnpm typecheck && pnpm test
pnpm eval:photos             # downloads seven test coins from Wikimedia Commons
pnpm eval                    # runs the agent on them; uses your plan or key
```

`evals/coins.json` holds the test coins with their known answers. They were chosen to be easy to get wrong, such as two coins with the same design where only one is silver. Add your own the same way.

| Folder | What is in it |
| --- | --- |
| `server/claude` | the two agents: `appraise.ts` and `webPrices.ts` |
| `server/valuation.ts` | the pricing rules |
| `server/numista.ts`, `server/metals.ts` | catalogue, metal prices and exchange rates |
| `src` | the interface |
| `data` | your collection, photos and keys (not in git) |

Metal prices come from [gold-api.com](https://gold-api.com) and exchange rates from the [European Central Bank](https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html).

MIT licence.
