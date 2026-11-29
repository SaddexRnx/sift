/**
 * One vocabulary, served to the UI and used by the CV parser.
 *
 * The onboarding dropdowns and the extractor must agree on what a "skill" is,
 * or the user picks "Kubernetes" from a list and their CV never confirms it.
 * Keeping the list here means adding one entry improves both.
 */

export type Country = { code: string; name: string; region: 'eu' | 'emea' | 'na' | 'apac' | 'latam' | 'mena' };

export const COUNTRIES: Country[] = [
  { code: 'DE', name: 'Germany', region: 'eu' },
  { code: 'AT', name: 'Austria', region: 'eu' },
  { code: 'CH', name: 'Switzerland', region: 'eu' },
  { code: 'NL', name: 'Netherlands', region: 'eu' },
  { code: 'BE', name: 'Belgium', region: 'eu' },
  { code: 'FR', name: 'France', region: 'eu' },
  { code: 'ES', name: 'Spain', region: 'eu' },
  { code: 'PT', name: 'Portugal', region: 'eu' },
  { code: 'IT', name: 'Italy', region: 'eu' },
  { code: 'IE', name: 'Ireland', region: 'eu' },
  { code: 'LU', name: 'Luxembourg', region: 'eu' },
  { code: 'DK', name: 'Denmark', region: 'eu' },
  { code: 'SE', name: 'Sweden', region: 'eu' },
  { code: 'NO', name: 'Norway', region: 'eu' },
  { code: 'FI', name: 'Finland', region: 'eu' },
  { code: 'PL', name: 'Poland', region: 'eu' },
  { code: 'CZ', name: 'Czechia', region: 'eu' },
  { code: 'SK', name: 'Slovakia', region: 'eu' },
  { code: 'HU', name: 'Hungary', region: 'eu' },
  { code: 'RO', name: 'Romania', region: 'eu' },
  { code: 'BG', name: 'Bulgaria', region: 'eu' },
  { code: 'GR', name: 'Greece', region: 'eu' },
  { code: 'EE', name: 'Estonia', region: 'eu' },
  { code: 'LV', name: 'Latvia', region: 'eu' },
  { code: 'LT', name: 'Lithuania', region: 'eu' },
  { code: 'SI', name: 'Slovenia', region: 'eu' },
  { code: 'HR', name: 'Croatia', region: 'eu' },
  { code: 'GB', name: 'United Kingdom', region: 'eu' },
  { code: 'US', name: 'United States', region: 'na' },
  { code: 'CA', name: 'Canada', region: 'na' },
  { code: 'MX', name: 'Mexico', region: 'latam' },
  { code: 'BR', name: 'Brazil', region: 'latam' },
  { code: 'AR', name: 'Argentina', region: 'latam' },
  { code: 'AE', name: 'United Arab Emirates', region: 'mena' },
  { code: 'SA', name: 'Saudi Arabia', region: 'mena' },
  { code: 'QA', name: 'Qatar', region: 'mena' },
  { code: 'KW', name: 'Kuwait', region: 'mena' },
  { code: 'OM', name: 'Oman', region: 'mena' },
  { code: 'BH', name: 'Bahrain', region: 'mena' },
  { code: 'MA', name: 'Morocco', region: 'mena' },
  { code: 'TN', name: 'Tunisia', region: 'mena' },
  { code: 'DZ', name: 'Algeria', region: 'mena' },
  { code: 'EG', name: 'Egypt', region: 'mena' },
  { code: 'JO', name: 'Jordan', region: 'mena' },
  { code: 'LB', name: 'Lebanon', region: 'mena' },
  { code: 'TR', name: 'Türkiye', region: 'emea' },
  { code: 'IL', name: 'Israel', region: 'emea' },
  { code: 'ZA', name: 'South Africa', region: 'emea' },
  { code: 'NG', name: 'Nigeria', region: 'emea' },
  { code: 'KE', name: 'Kenya', region: 'emea' },
  { code: 'IN', name: 'India', region: 'apac' },
  { code: 'SG', name: 'Singapore', region: 'apac' },
  { code: 'JP', name: 'Japan', region: 'apac' },
  { code: 'KR', name: 'South Korea', region: 'apac' },
  { code: 'AU', name: 'Australia', region: 'apac' },
  { code: 'NZ', name: 'New Zealand', region: 'apac' },
];

export const COUNTRY_NAME = new Map(COUNTRIES.map((c) => [c.code, c.name]));

/** Titles, ordered so the picker reads like a career ladder. */
export const TITLES = [
  'Software Engineer', 'Senior Software Engineer', 'Staff Software Engineer', 'Principal Engineer',
  // Plenty of CVs say "Developer", not "Engineer". Without these a junior web
  // CV produces no titles at all and the profile cannot rank anything.
  'Software Developer', 'Web Developer', 'Frontend Developer', 'Backend Developer',
  'Full Stack Developer', 'Application Developer', 'Mobile Developer', 'Database Developer',
  'WordPress Developer', 'Junior Software Developer',
  'Backend Engineer', 'Frontend Engineer', 'Full Stack Engineer', 'Mobile Engineer',
  'Site Reliability Engineer', 'Platform Engineer', 'DevOps Engineer', 'Infrastructure Engineer',
  'Cloud Engineer', 'Security Engineer', 'Data Engineer', 'Analytics Engineer',
  'Machine Learning Engineer', 'MLOps Engineer', 'AI Engineer', 'Data Scientist',
  'Data Analyst', 'Business Intelligence Analyst', 'QA Engineer', 'Test Automation Engineer',
  'Embedded Engineer', 'Firmware Engineer', 'Hardware Engineer', 'Systems Engineer',
  'Network Engineer', 'Database Administrator', 'Solutions Architect', 'Cloud Architect',
  'Engineering Manager', 'Director of Engineering', 'Head of Engineering', 'VP Engineering',
  'Chief Technology Officer', 'Technical Lead', 'Tech Lead', 'Scrum Master',
  'Product Manager', 'Senior Product Manager', 'Product Owner', 'Program Manager',
  'Project Manager', 'Technical Program Manager', 'Delivery Manager',
  'UX Designer', 'UI Designer', 'Product Designer', 'UX Researcher', 'Design Lead',
  'Technical Writer', 'Developer Advocate', 'Support Engineer', 'Customer Success Engineer',
  'Sales Engineer', 'Solutions Engineer', 'Implementation Engineer',
  'HSE Engineer', 'HSE Officer', 'Safety Engineer', 'QA/QC Engineer', 'Mechanical Engineer',
  'Electrical Engineer', 'Civil Engineer', 'Process Engineer', 'Instrumentation Engineer',
  'Maintenance Engineer', 'Field Engineer', 'Commissioning Engineer', 'Project Engineer',
  'Site Engineer', 'Planning Engineer', 'Cost Engineer', 'Welding Inspector',
  'Operations Manager', 'Plant Manager', 'Production Manager', 'Supply Chain Manager',
  'Warehouse Supervisor', 'Logistics Coordinator', 'Procurement Specialist',
  'Financial Analyst', 'Accountant', 'Controller', 'Recruiter', 'HR Manager',
  'Marketing Manager', 'Content Strategist', 'Growth Manager', 'Account Executive',
];

/** Skills, grouped by what they are, so the picker can show sections. */
export const SKILLS: Array<{ group: string; items: string[] }> = [
  {
    group: 'Languages',
    items: ['JavaScript', 'TypeScript', 'Python', 'Go', 'Java', 'Kotlin', 'Swift', 'Rust', 'C', 'C++', 'C#',
      'PHP', 'Ruby', 'Scala', 'Elixir', 'Dart', 'SQL', 'Bash', 'PowerShell', 'R', 'MATLAB', 'Lua', 'Perl', 'VBA'],
  },
  {
    group: 'Frontend',
    items: ['React', 'Next.js', 'Vue', 'Nuxt', 'Svelte', 'Angular', 'Redux', 'Tailwind CSS', 'SASS',
      'HTML', 'HTML5', 'CSS', 'CSS3', 'Vite', 'Webpack', 'React Native', 'Flutter', 'Electron', 'Storybook',
      'Accessibility (WCAG)', 'Figma', 'WordPress', 'Jest', 'Vitest', 'Playwright'],
  },
  {
    group: 'Backend',
    items: ['Node.js', 'Express', 'NestJS', 'Django', 'Flask', 'FastAPI', 'Spring Boot', '.NET',
      'Rails', 'Laravel', 'GraphQL', 'REST APIs', 'gRPC', 'Kafka', 'RabbitMQ', 'Redis',
      'Celery', 'WebSockets', 'OAuth', 'Microservices'],
  },
  {
    group: 'Data',
    items: ['PostgreSQL', 'MySQL', 'MongoDB', 'SQLite', 'DynamoDB', 'Cassandra', 'Elasticsearch',
      'ClickHouse', 'Snowflake', 'BigQuery', 'Redshift', 'dbt', 'Airflow', 'Spark', 'Flink',
      'Pandas', 'NumPy', 'ETL', 'Data Modeling', 'Tableau', 'Power BI', 'Looker', 'Metabase',
      'Supabase', 'Firebase'],
  },
  {
    group: 'Cloud & platform',
    items: ['AWS', 'GCP', 'Azure', 'Docker', 'Kubernetes', 'Terraform', 'Pulumi', 'Ansible',
      'Helm', 'ArgoCD', 'GitHub Actions', 'GitLab CI', 'Jenkins', 'CircleCI', 'Linux',
      'Nginx', 'Prometheus', 'Grafana', 'OpenTelemetry', 'Datadog', 'Sentry', 'Istio',
      'Lambda', 'S3', 'EC2', 'Cloudflare', 'Vercel'],
  },
  {
    group: 'AI & ML',
    items: ['PyTorch', 'TensorFlow', 'scikit-learn', 'Hugging Face', 'LangChain', 'OpenAI API',
      'LLMs', 'RAG', 'Vector databases', 'Prompt engineering', 'Computer vision', 'NLP',
      'MLflow', 'Kubeflow', 'Fine-tuning'],
  },
  {
    group: 'Engineering practice',
    items: ['Git', 'Code review', 'Unit testing', 'Integration testing', 'TDD', 'CI/CD',
      'Agile', 'Scrum', 'Kanban', 'System design', 'Distributed systems', 'Performance tuning',
      'Incident response', 'Observability', 'Documentation', 'Mentoring'],
  },
  {
    group: 'Safety & industry',
    items: ['HSE management', 'Risk assessment', 'ISO 45001', 'ISO 9001', 'ISO 14001',
      'Permit to work', 'Lockout/Tagout', 'HAZOP', 'Incident investigation', 'Root cause analysis',
      'Fire safety', 'Confined space', 'Working at height', 'Scaffolding', 'Lifting operations',
      'NEBOSH', 'IOSH', 'OSHA', '5S', 'Lean', 'Six Sigma', 'Kaizen', 'AutoCAD', 'SolidWorks',
      'PLC', 'SCADA', 'HVAC', 'Piping', 'Welding', 'NDT', 'Commissioning'],
  },
  {
    group: 'Business',
    items: ['Project planning', 'Budgeting', 'Stakeholder management', 'Vendor management',
      'Contract management', 'Excel', 'Salesforce', 'HubSpot', 'SEO', 'Google Analytics',
      'Copywriting', 'Paid ads', 'Customer research', 'OKRs', 'Roadmapping'],
  },
];

export const SKILL_LIST = SKILLS.flatMap((g) => g.items);

export const LANGUAGES = [
  'English', 'German', 'French', 'Spanish', 'Italian', 'Portuguese', 'Dutch', 'Polish',
  'Czech', 'Romanian', 'Greek', 'Turkish', 'Arabic', 'Russian', 'Ukrainian', 'Hindi',
  'Mandarin', 'Japanese', 'Korean', 'Swedish', 'Danish', 'Norwegian', 'Finnish', 'Hebrew',
];

export const SENIORITIES = ['intern', 'junior', 'mid', 'senior', 'staff', 'lead', 'principal', 'exec'];

/**
 * Spelling variants. A CV says "Postgres", the dropdown says "PostgreSQL"; both
 * have to land on the same fact or the match silently disappears.
 */
export const SKILL_ALIASES: Record<string, string[]> = {
  PostgreSQL: ['postgres', 'psql', 'pgsql'],
  HTML: ['html5'],
  CSS: ['css3', 'css 3'],
  'Tailwind CSS': ['tailwind', 'tailwindcss'],
  'REST APIs': ['rest', 'rest api', 'restful'],
  'Unit testing': ['unittest', 'unit tests'],
  Jest: ['jest.js'],
  Playwright: ['playwrite'],
  JavaScript: ['js', 'es6', 'ecmascript'],
  TypeScript: ['ts'],
  Kubernetes: ['k8s', 'eks', 'gke', 'aks'],
  'Node.js': ['nodejs', 'node js', 'node'],
  React: ['reactjs', 'react.js'],
  'Vue': ['vuejs', 'vue.js', 'vue3'],
  'Next.js': ['nextjs', 'next js'],
  GCP: ['google cloud', 'google cloud platform'],
  AWS: ['amazon web services'],
  'C#': ['csharp', 'c sharp', '.net core', 'dotnet'],
  '.NET': ['dotnet', 'asp.net', 'dot net'],
  'C++': ['cpp', 'c plus plus'],
  Terraform: ['tf', 'opentofu'],
  'GitHub Actions': ['gh actions'],
  'GitLab CI': ['gitlab-ci', 'gitlab ci/cd'],
  Elasticsearch: ['elastic search', 'opensearch'],
  Snowflake: ['snowflake db'],
  'Power BI': ['powerbi'],
  'scikit-learn': ['sklearn', 'scikit learn'],
  'Hugging Face': ['huggingface', 'hf hub'],
  'OpenAI API': ['openai', 'gpt-4', 'gpt4'],
  LLMs: ['llm', 'large language models'],
  'Vector databases': ['vector db', 'pgvector', 'pinecone', 'weaviate', 'qdrant', 'milvus'],
  'Prompt engineering': ['prompting'],
  'CI/CD': ['cicd', 'ci cd', 'continuous integration'],
  'Incident response': ['on-call', 'oncall', 'on call'],
  'System design': ['systems design', 'architecture design'],
  'Distributed systems': ['distributed system'],
  'Unit testing': ['unit tests', 'jest', 'pytest', 'junit', 'vitest', 'mocha'],
  'Integration testing': ['e2e', 'end-to-end testing', 'cypress', 'playwright', 'selenium'],
  'HSE management': ['health and safety', 'health & safety', 'occupational safety', 'arbeitssicherheit'],
  'Risk assessment': ['risk assessments', 'hira', 'jha', 'job hazard analysis'],
  'Permit to work': ['ptw', 'work permit system'],
  NEBOSH: ['nebosh igc', 'nebosh certificate'],
  'Root cause analysis': ['rca', '5 whys', 'fishbone'],
  'Lifting operations': ['lifting plan', 'rigging'],
  PLC: ['plc programming', 'siemens s7', 'allen bradley', 'tia portal'],
  SCADA: ['dcs', 'hmi'],
  AutoCAD: ['auto cad', 'autocad 2d'],
  SolidWorks: ['solid works'],
  NDT: ['non-destructive testing', 'ndt testing', 'nde'],
  'Project planning': ['ms project', 'primavera', 'p6'],
  Excel: ['ms excel', 'microsoft excel', 'spreadsheets'],
  'Stakeholder management': ['stakeholder engagement'],
  React: ['reactjs', 'react.js'],
};
