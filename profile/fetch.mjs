import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const config = JSON.parse(fs.readFileSync(path.join(here, "config.json"), "utf8"));
const outputPath = path.join(here, "data", "github.json");

const token = process.env.GITHUB_TOKEN;
if (!token) {
  console.log("No GITHUB_TOKEN set. Skipping fetch; render.mjs will use labeled sample data.");
  process.exit(0);
}

const to = new Date();
const from = new Date(to.getTime() - 364 * 24 * 60 * 60 * 1000);

const query = `
  query ProfileData($login: String!, $from: DateTime!, $to: DateTime!) {
    user(login: $login) {
      login
      name
      followers {
        totalCount
      }
      contributionsCollection(from: $from, to: $to) {
        totalCommitContributions
        totalPullRequestContributions
        totalIssueContributions
        totalRepositoryContributions
        contributionCalendar {
          totalContributions
          weeks {
            contributionDays {
              date
              contributionCount
            }
          }
        }
      }
      repositories(
        first: 100
        ownerAffiliations: OWNER
        isFork: false
        privacy: PUBLIC
        orderBy: { field: PUSHED_AT, direction: DESC }
      ) {
        totalCount
        nodes {
          name
          url
          description
          stargazerCount
          primaryLanguage {
            name
            color
          }
          repositoryTopics(first: 10) {
            nodes {
              topic {
                name
              }
            }
          }
          languages(first: 20, orderBy: { field: SIZE, direction: DESC }) {
            edges {
              size
              node {
                name
                color
              }
            }
          }
        }
      }
    }
  }
`;

function dayKey(date) {
  return date.toISOString().slice(0, 10);
}

function computeStreaks(days, today) {
  const sorted = days
    .filter((day) => day.date <= today)
    .slice()
    .sort((a, b) => a.date.localeCompare(b.date));

  let longest = { length: 0, start: null, end: null };
  let run = null;

  for (const day of sorted) {
    if (day.count > 0) {
      if (!run) run = { length: 0, start: day.date, end: day.date };
      run.length += 1;
      run.end = day.date;
      if (run.length > longest.length) longest = { ...run };
    } else {
      run = null;
    }
  }

  let current = { length: 0, start: null, end: null };
  let index = sorted.length - 1;

  if (index >= 0 && sorted[index].date === today && sorted[index].count === 0) {
    index -= 1;
  }

  while (index >= 0 && sorted[index].count > 0) {
    if (!current.end) current.end = sorted[index].date;
    current.start = sorted[index].date;
    current.length += 1;
    index -= 1;
  }

  return { current, longest };
}

function fail(message) {
  throw new Error(message);
}

async function main() {
  const response = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "User-Agent": "kayrafarfar-profile-cards",
    },
    body: JSON.stringify({
      query,
      variables: {
        login: config.username,
        from: from.toISOString(),
        to: to.toISOString(),
      },
    }),
  });

  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    fail(`GitHub API returned HTTP ${response.status}: ${JSON.stringify(payload)}`);
  }
  if (!payload || payload.errors?.length) {
    fail(`GitHub GraphQL error: ${JSON.stringify(payload?.errors ?? payload)}`);
  }

  const user = payload.data?.user;
  if (!user) fail(`GitHub user "${config.username}" was not returned.`);

  const calendar = user.contributionsCollection.contributionCalendar;
  const weeks = calendar.weeks.map((week) => ({
    days: week.contributionDays.map((day) => ({
      date: day.date,
      count: day.contributionCount,
    })),
  }));

  const days = weeks.flatMap((week) => week.days);
  const repositories = user.repositories.nodes ?? [];

  const languages = new Map();
  let stars = 0;

  for (const repo of repositories) {
    stars += repo.stargazerCount ?? 0;
    for (const edge of repo.languages?.edges ?? []) {
      const name = edge.node?.name;
      if (!name) continue;
      const entry = languages.get(name) ?? {
        name,
        color: edge.node.color ?? null,
        size: 0,
      };
      entry.size += edge.size ?? 0;
      if (!entry.color && edge.node.color) entry.color = edge.node.color;
      languages.set(name, entry);
    }
  }

  const output = {
    fetchedAt: new Date().toISOString(),
    source: "github",
    user: {
      login: user.login,
      name: user.name,
      followers: user.followers?.totalCount ?? 0,
    },
    stats: {
      commits: user.contributionsCollection.totalCommitContributions ?? 0,
      pullRequests: user.contributionsCollection.totalPullRequestContributions ?? 0,
      issues: user.contributionsCollection.totalIssueContributions ?? 0,
      stars,
      repos: user.repositories.totalCount ?? repositories.length,
      followers: user.followers?.totalCount ?? 0,
    },
    calendar: {
      totalContributions: calendar.totalContributions ?? 0,
      weeks,
    },
    languages: [...languages.values()].sort((a, b) => b.size - a.size).slice(0, 12),
    streaks: computeStreaks(days, dayKey(to)),
  };

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, "utf8");
  console.log(
    `Saved GitHub data: ${output.calendar.totalContributions} contributions, ` +
      `${output.stats.repos} repos, ${output.languages.length} languages.`,
  );
}

main().catch((error) => {
  console.error(`GitHub fetch failed: ${error.message}`);
  process.exit(1);
});
