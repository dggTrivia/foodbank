# FoodBank

FoodBank is a personal recipe book and grocery checklist. The app is a TypeScript frontend with Supabase Auth, Postgres and a small Edge Function for recipe imports. GitHub Pages serves the interface.

## Local preview

Use Node 24 or newer.

```sh
npm ci
npm test
npm run dev
```

Open [the local preview](http://127.0.0.1:5173). Without Supabase credentials, the development server uses browser storage. **Try two examples** gives you recipes that share an onion and olive oil. Hosted builds require sign-in and have no preview mode. A preview kitchen is separate from a hosted account.

Run the browser regression tests with `npx playwright install --only-shell chromium` followed by `npm run test:browser`. The tests start their own local preview and use synthetic kitchens.

## Resume across devices

Sign in to the same FoodBank account on both devices. Wait for **Progress synced** on the first device before switching. The Recipe Book offers **Resume cooking**, and Shopping offers **Resume shopping review**. Timers use their saved end times. Changes made with the app open while offline stay in that browser until it reconnects.

## Hosted setup

GitHub Free Pages requires a public publishing repository. The default site URL includes the GitHub account and repository name. The repository exposes its files and commit history, including author names and commit email addresses. Use a GitHub `noreply` address and the intended author name for this checkout before the first commit if you want to keep your personal details private. Kitchen entries and login details belong in Supabase, and exports belong in your private files. The browser bundle exposes the Supabase project URL and publishable key. [GitHub Pages publishing](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site) · [GitHub commit email settings](https://docs.github.com/en/account-and-profile/how-tos/email-preferences/setting-your-commit-email-address) · [Supabase API keys](https://supabase.com/docs/guides/getting-started/api-keys)

FoodBank's sign-in form sends credentials directly from the browser to Supabase Auth over HTTPS. Review GitHub's guidance on password transactions when choosing a host for the sign-in form. [GitHub Pages usage limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits)

1. Choose an authorized GitHub repository and Supabase Free project. Check the Supabase project ref before linking the CLI. Apply [the database migration](supabase/migrations/202612090001_foodbank.sql) with `supabase db push` after linking, or apply it once in the SQL Editor for a dashboard-managed deployment. The migration blocks unauthenticated access. Signed-in accounts can read, create, edit, and delete their own entries. [Row Level Security](https://supabase.com/docs/guides/database/postgres/row-level-security)
2. In the hosted Supabase Auth settings, enable email/password and disable public signup and anonymous sign-in. Create and confirm the owner's account through **Authentication → Users**. Set the Auth Site URL to the full deployed Pages URL, including the repository path. The settings in `supabase/config.toml` apply when running Supabase locally. [Supabase user management](https://supabase.com/docs/guides/auth/users) · [Auth configuration](https://supabase.com/docs/guides/local-development/cli/config)
3. Set the Edge Function secret `FOODBANK_ORIGINS` to the exact site origin, such as `https://YOUR-GITHUB-NAME.github.io`. Use a comma between origins. Run `supabase functions deploy import-recipe --no-verify-jwt` in the linked project. The function verifies the user's JWT through Supabase Auth before fetching a recipe.
4. In **Settings → Secrets and variables → Actions → Variables**, set `VITE_SUPABASE_URL` to the project's HTTPS URL and `VITE_SUPABASE_PUBLISHABLE_KEY` to its `sb_publishable_…` key. Keep the owner password, Supabase access token, database password, and any elevated API keys outside GitHub and the frontend. In **Settings → Pages**, choose **GitHub Actions** and run **Publish FoodBank to GitHub Pages**. The workflow also runs on pushes to `main` and `master`.
5. For a loopback frontend test against an authorized hosted backend, copy [.env.example](.env.example) to `.env.local`, add the project URL and publishable key, and run the dev server. Add `http://127.0.0.1:5173` to `FOODBANK_ORIGINS` if you also need to test direct recipe imports from the preview.

## Deployment verification

Use synthetic data and disposable accounts before adding real kitchen entries.

- In a fresh browser profile, open the Pages URL and check that it asks for sign-in. Sign in as the owner. Add a synthetic recipe, reload to confirm it persists, edit it, and verify the edit in a second browser session signed in as the owner.
- Sign out, then open the site in a separate profile with a second confirmed test account. Check that the owner's synthetic recipe is absent. For a policy check through the Supabase Data API, use the second account's session to select, update, and delete the known owner row by ID. Each should affect zero rows. Attempting to insert with the owner's `owner_id` should be denied. An unauthenticated request with only the publishable key should also be denied. Recheck the owner's row, then remove the synthetic recipe and disposable account.
- Build and serve the production bundle with the Supabase variables unset, using an isolated checkout or environment with no `.env.local` file. The page should report that its Supabase connection is required and show no kitchen or sign-in form. Before publication, the workflow checks the Supabase URL and publishable key while also checking the Auth settings and the Data API's denial of unauthenticated access.

## Codex recipe imports

On Windows, Codex can prepare a private JSON batch under `.foodbank/` and import it to the same account as the hosted Recipe Book. Use PowerShell 7. Copy the project's URL and publishable key into `.foodbank/connection.env` using the names in `.env.example`, or pass an existing connection file with `-Config`. Preview is local and can be used without signing in.

```powershell
./scripts/import-recipes.ps1 -Batch ./.foodbank/recipes.json -Preview
./scripts/import-recipes.ps1 -Batch ./.foodbank/recipes.json -SignIn
./scripts/import-recipes.ps1 -Batch ./.foodbank/next-recipes.json
```

Enter your FoodBank credentials directly into PowerShell on the first import. Subsequent imports reuse the Windows-encrypted session in `.foodbank/` for the current Windows account and Supabase project. The importer uses the same account-level access controls as the website, and skips saved source links and repeated entries. A revoked session can be replaced by running the command with `-SignIn` again.

Give Codex the source links and ask it to return a batch in this format. Include useful tags supported by the source, such as cuisine, main protein, noodles, one pot, serve cold, budget-friendly, or day-before prep. Paste the JSON into **Add recipe → Codex import**, then review what to save. FoodBank adds tags from the recipe's timing, ingredients, title, and directions. Use **Write a recipe** in the same dialog for your own recipes. Quantities can be numeric or fractions. Store temperatures in the step text. Use minutes for times, and use zero-based ingredient indexes when linking amounts to steps.

```json
{
  "recipes": [
    {
      "title": "Tomato pasta",
      "source": "https://example.com/tomato-pasta",
      "servings": 2,
      "prep": 10,
      "cook": 20,
      "total": 30,
      "tags": ["Pasta", "Weeknight", "Vegetarian"],
      "ingredients": [
        "200 g pasta",
        {"name": "crushed tomatoes", "amount": 400, "unit": "g"}
      ],
      "steps": [
        {"text": "Cook the pasta according to the package.", "uses": [{"ingredient": 0}]},
        {"text": "Heat the crushed tomatoes and toss with the drained pasta.", "uses": [{"ingredient": 1}]}
      ]
    }
  ]
}
```

Use `"fraction": 0.5` on a step ingredient to show half of its quantity. Explicit or clearly written minute durations can become timers. A missing or ambiguous quantity remains unmeasured. Recipe source URLs detect duplicate imports after removing common tracking parameters. Direct link extraction falls back to saving a link or pasting a batch when a site is unsupported.

## First release boundaries

Each signed-in account has its own kitchen; a future invitation flow can share that kitchen with family. Recipe photos, offline shopping edits, voice controls, and timing several dishes together are later work. Shopping math uses measured ingredients before applying a one-trip cupboard check. Unknown or incompatible units remain separate. A cup-to-gram conversion uses a small set of known ingredients from the [King Arthur ingredient weight chart](https://www.kingarthurbaking.com/learn/ingredient-weight-chart), and other volumes stay in milliliters.
