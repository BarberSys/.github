# Project sprint maintenance

This organization configuration creates iteration entries in an organization-level GitHub Project. Application code and private product documentation remain in their owning repositories.

## Behavior

The `Maintain project sprints` workflow runs daily at 08:17 UTC and can also be dispatched manually. Calendar comparisons use Europe/Lisbon. GitHub schedules can be delayed; each run catches up and is idempotent. In a public repository, GitHub can disable schedules after 60 days without repository activity; monitor Actions and re-enable the schedule if needed.

The job keeps two future sprints available, each lasting 14 days. It appends after the last existing iteration and continues the largest `Sprint <number>` title. It preserves completed iterations, existing IDs, titles, dates, durations and historical breaks. It does not move issues between sprints, assign people, change statuses or modify repository code. Create the initial sprint manually; an empty field or an unexpected naming/cadence configuration fails for review.

The field update replaces the full iteration configuration. The job includes existing IDs, re-reads immediately before writing, aborts if the configuration changed, and verifies all entries after writing. GitHub has no compare-and-swap argument for this mutation: avoid manually editing the iteration field while the job runs. Workflow concurrency prevents overlapping runs from this repository, not other clients. Do not retry blindly after a verification error; inspect the field first. Never restore an old snapshot over newer edits.

## Enable

1. Review and merge this workflow into the default branch. The separate `Check sprint automation` workflow runs credential-free unit and mocked API tests on PRs.
2. An organization administrator creates a fine-grained personal access token owned by the organization with organization **Projects: read and write**, or supplies an existing appropriate automation credential. The account must have edit access to the target project; satisfy organization token approval/SSO requirements. Keep repository permissions minimal. Set an expiry and arrange rotation. The repository-scoped `GITHUB_TOKEN` cannot edit an organization project.
3. Store the credential as the repository Actions secret **`PROJECTS_TOKEN`**, or an organization Actions secret scoped to this repository. Do not paste it into an issue, PR or chat. Organization and repository Actions policies must permit the workflow.
4. The organization defaults to the repository owner, project number to `1`, and field name to `Sprint`. Set Actions variable **`SPRINT_PROJECT_NUMBER`** for a different project. The job deliberately does not choose a different field automatically.
5. Dispatch with **apply unchecked**. Confirm that read access succeeds and review the reported counts. Private project titles and iteration details are excluded from public logs.
6. Dispatch with **apply checked**. Confirm successful verification, then check in the project UI that existing issue Sprint assignments remain intact and that two future iterations exist. This first authenticated run is required before considering the integration validated. The daily schedule applies automatically after merge; configure and validate promptly, or disable the workflow until ready.

The workflow is not live merely because its tests pass or a PR is opened. It needs a merge, an authorized credential and a successful authenticated run. To stop it, disable `Maintain project sprints` in Actions. This preserves project data.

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
- [GitHub Actions schedule behavior](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule)
