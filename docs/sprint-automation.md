# Project sprint maintenance

This organization configuration creates iteration entries in an organization-level GitHub Project. Application code and private product documentation remain in their owning repositories.

## Behavior

The `Maintain project sprints` workflow runs daily at 08:17 UTC and can also be dispatched manually. Scheduled Project API access is opt-in: set the Actions variable `SPRINT_AUTOMATION_ENABLED` to `true` after completing setup and manual validation. Until then, scheduled runs execute the credential-free tests and report **setup required** in a notice and job summary, without contacting the Project API. A successful inactive schedule is not evidence that sprint creation works. Manual dispatch remains available for setup, and missing/invalid configuration fails with a specific error. Once enabled, missing credentials or API failures continue to fail the job.

Calendar comparisons use Europe/Lisbon. GitHub schedules can be delayed; each enabled run catches up and is idempotent. In a public repository, GitHub can disable schedules after 60 days without repository activity; monitor Actions and re-enable the schedule if needed.

The job keeps two future sprints available, each lasting 14 days. It appends after the last existing iteration and continues the largest `Sprint <number>` title. It preserves completed iterations, existing IDs, titles, dates, durations and historical breaks. It does not move issues between sprints, assign people, change statuses or modify repository code. Create the initial sprint manually; an empty field or an unexpected naming/cadence configuration fails for review.

The field update replaces the full iteration configuration. The job includes existing IDs, re-reads immediately before writing, aborts if the configuration changed, and verifies all entries after writing. GitHub has no compare-and-swap argument for this mutation: avoid manually editing the iteration field while the job runs. Workflow concurrency prevents overlapping runs from this repository, not other clients. Do not retry blindly after a verification error; inspect the field first. Never restore an old snapshot over newer edits.

## Enable

1. Review and merge this workflow into the default branch. The separate `Check sprint automation` workflow runs credential-free unit and mocked API tests on PRs.
2. A user with edit access to the target project creates a fine-grained personal access token with the organization as **Resource owner** and organization **Projects: read and write**, or supplies an existing appropriate automation credential. Satisfy organization token approval/SSO requirements. Keep repository permissions minimal. Set an expiry and arrange rotation. The repository-scoped `GITHUB_TOKEN` cannot edit an organization project.
3. Store the credential as the repository Actions secret **`PROJECTS_TOKEN`**, or an organization Actions secret scoped to this repository. Do not paste it into an issue, PR or chat. Organization and repository Actions policies must permit the workflow.
4. The organization defaults to the repository owner, project number to `1`, and field name to `Sprint`. Set Actions variable **`SPRINT_PROJECT_NUMBER`** for a different project. The job deliberately does not choose a different field automatically.
5. Dispatch with **apply unchecked**. Confirm that read access succeeds and review the reported counts. Private project titles and iteration details are excluded from public logs.
6. Dispatch with **apply checked**. Confirm successful verification, then check in the project UI that existing issue Sprint assignments remain intact and that two future iterations exist. This first authenticated run is required before considering the integration validated.
7. Set the repository Actions variable **`SPRINT_AUTOMATION_ENABLED`** to **`true`** to enable scheduled maintenance. Leave it absent or set it to `false` to pause scheduled Project API access. Manual dispatch ignores this opt-in so setup and recovery can still be tested. The variable is not a credential and does not replace `PROJECTS_TOKEN`.

The workflow is not live merely because its tests pass or a PR is opened. It needs a merge, an authorized credential and a successful authenticated run. To stop it, disable `Maintain project sprints` in Actions. This preserves project data.

## Setup in GitHub

For `BarberSys/.github`, complete these steps in your own GitHub session. Never send the credential through chat or put it in a repository variable.

1. Open [new fine-grained token](https://github.com/settings/personal-access-tokens/new). Give it a recognizable name such as **BarberSys sprint automation**, choose **BarberSys** as Resource owner, and set a finite expiry. Use an account that can edit the intended organization Project. Grant organization **Projects → Read and write**. Keep repository access limited to `.github` and avoid unrelated repository permissions. Complete any organization approval required before continuing.
2. Open [repository Actions secrets](https://github.com/BarberSys/.github/settings/secrets/actions) → **New repository secret**. Name it **`PROJECTS_TOKEN`** and paste the token only in GitHub's secret-value field.
3. Check the target Project URL. For `https://github.com/orgs/BarberSys/projects/1`, the project number is `1`, already the default. For another number, set **`SPRINT_PROJECT_NUMBER`** in [repository Actions variables](https://github.com/BarberSys/.github/settings/variables/actions). The target must have an iteration field named **Sprint**, configured for 14 days with at least one existing `Sprint <number>` entry.
4. Open [Maintain project sprints](https://github.com/BarberSys/.github/actions/workflows/maintain-sprints.yml) → **Run workflow** on `main`, leaving **apply unchecked**. Confirm the API read succeeds and the log reports preserved/addition counts. No sprint is created in this dry run.
5. Run it again with **apply checked**. Confirm the verification succeeds; inspect the Project to confirm existing issue assignments remain and two future sprints exist.
6. In [repository Actions variables](https://github.com/BarberSys/.github/settings/variables/actions), create **`SPRINT_AUTOMATION_ENABLED`** with value **`true`**. The daily run can now apply changes. If a token expires, replace the secret and validate a manual dry run before resuming; do not broaden permissions blindly.

Token creation and secret entry are manual account-administration steps. Local/mock tests cannot validate this credential or prove that the private Project is reachable.

## Failure investigated on 14 December 2026

[Scheduled run #6](https://github.com/BarberSys/.github/actions/runs/49181271590) passed the planner/API-orchestration tests, then failed before the first API call because `PROJECTS_TOKEN` was empty. The old CLI grouped missing token/owner/project configuration into one error. No authenticated sprint maintenance was established by that run. GitHub's informational banner about future installation-token formats was not the failure: this client treats tokens as opaque values, and the failed run had no credential.

The setup correction adds the explicit schedule opt-in, an inactive-run notice/summary and specific CLI configuration errors. Manual validation remains a real failure when the credential is missing. Regression tests exercise actual CLI processes for missing/blank tokens, missing owner and invalid project numbers, ensuring the credential does not appear in errors. The complete local suite passes 24 tests; authenticated Project access remains pending the manual setup above.

## Local checks

Requires Node.js 20 or later, with no package installation:

```sh
node --test scripts/maintain-sprints.test.mjs
node scripts/maintain-sprints.mjs --dry-run
```

The second command requires `PROJECTS_TOKEN`, `PROJECT_OWNER` and `PROJECT_NUMBER` in the environment. `PROJECT_FIELD` defaults to `Sprint`. `--apply` is the explicit write mode. Never commit environment files or credentials.

## References

- [GitHub iteration fields](https://docs.github.com/en/issues/planning-and-tracking-with-projects/understanding-fields/about-iteration-fields)
- [Current GraphQL Projects schema](https://docs.github.com/en/graphql/reference/projects) (`ProjectV2Iteration.id`, `ProjectV2IterationFieldConfigurationInput`, `UpdateProjectV2FieldInput`)
- [Project API authentication and management](https://docs.github.com/en/issues/planning-and-tracking-with-projects/automating-your-project/using-the-api-to-manage-projects)
- [Organization Project token permissions](https://github.github.com/gh-aw/reference/auth-projects/#organization-owned-projects)
- [Creating an Actions repository secret](https://docs.github.com/en/actions/security-for-github-actions/security-guides/using-secrets-in-github-actions#creating-secrets-for-a-repository)
- [GitHub Actions schedule behavior](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule)
