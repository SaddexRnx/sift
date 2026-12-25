// How each source writes its own name. Anything not listed is title-cased.
const NAMES: Record<string, string> = {
  remoteok: 'Remote OK',
  weworkremotely: 'We Work Remotely',
  workingnomads: 'Working Nomads',
  remotejobs: 'RemoteJobs.org',
  smartrecruiters: 'SmartRecruiters',
  bamboohr: 'BambooHR',
  yubhub: 'YubHub',
  wordpressjobs: 'WordPress Jobs',
  arbeitsagentur: 'Arbeitsagentur',
  jobsche: 'Jobs.ch',
  jobtech: 'JobTech',
  francetravail: 'France Travail',
  hn: 'Hacker News',
  berlinstartupjobs: 'Berlin Startup Jobs',
  themuse: 'The Muse',
  jobseveryhour: 'JobsEveryHour',
  nofluffjobs: 'No Fluff Jobs',
  devitjobs: 'DevITjobs',
  volunteerconnector: 'VolunteerConnector',
};

export function sourceLabel(source: string): string {
  const id = String(source || '');
  return NAMES[id] || id.replace(/[_-]+/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}
