export interface TeamSquad {
  name: string;
  shortName: string;
  batters: string[];
  bowlers: string[];
}

export const INDIA_XI: TeamSquad = {
  name: 'India XI',
  shortName: 'IND',
  batters: [
    'Rohit Sharma',
    'Shubman Gill',
    'Virat Kohli',
    'Suryakumar Yadav',
    'KL Rahul',
    'Hardik Pandya',
    'Ravindra Jadeja',
    'Axar Patel',
    'Kuldeep Yadav',
    'Jasprit Bumrah',
    'Mohammed Siraj',
  ],
  bowlers: [
    'Jasprit Bumrah',
    'Mohammed Siraj',
    'Hardik Pandya',
    'Ravindra Jadeja',
    'Axar Patel',
    'Kuldeep Yadav',
  ],
};

export const AUSTRALIA_XI: TeamSquad = {
  name: 'Australia XI',
  shortName: 'AUS',
  batters: [
    'Travis Head',
    'David Warner',
    'Mitchell Marsh',
    'Glenn Maxwell',
    'Steve Smith',
    'Marcus Stoinis',
    'Matthew Wade',
    'Pat Cummins',
    'Mitchell Starc',
    'Adam Zampa',
    'Josh Hazlewood',
  ],
  bowlers: [
    'Mitchell Starc',
    'Josh Hazlewood',
    'Pat Cummins',
    'Adam Zampa',
    'Glenn Maxwell',
    'Marcus Stoinis',
  ],
};

export const TEAMS_BY_NAME: Record<string, TeamSquad> = {
  [INDIA_XI.name]: INDIA_XI,
  [AUSTRALIA_XI.name]: AUSTRALIA_XI,
};

export function getSquad(teamName: string): TeamSquad {
  if (TEAMS_BY_NAME[teamName]) return TEAMS_BY_NAME[teamName];
  // Deterministic fallback for any custom team names
  const shortName = teamName
    .split(/\s+/)
    .map((w) => w[0] ?? '')
    .join('')
    .toUpperCase()
    .slice(0, 3) || 'TM';
  return {
    name: teamName,
    shortName,
    batters: Array.from({ length: 11 }, (_, i) => `${shortName} Batter ${i + 1}`),
    bowlers: Array.from({ length: 6 }, (_, i) => `${shortName} Bowler ${i + 1}`),
  };
}
