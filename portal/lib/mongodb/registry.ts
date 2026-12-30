export type RelationMeta = {
  model: string;
  localField: string;
  foreignField: string;
  many: boolean;
};

export type ModelMeta = {
  model: string;
  collection: string;
  idField: string;
  objectIdFields: Set<string>;
  relations?: Record<string, RelationMeta>;
};

type ModelDefinition = {
  collection: string;
  // defaults to "id"
  idField?: string;
  // when false, id field is not auto-treated as ObjectId
  usesObjectIdId?: boolean;
  objectIdFields?: string[];
  relations?: Record<string, RelationMeta>;
};

function defineModelRegistry<T extends Record<string, ModelDefinition>>(
  defs: T,
) {
  const out = {} as Record<keyof T, ModelMeta>;

  for (const [model, def] of Object.entries(defs) as Array<
    [keyof T, T[keyof T]]
  >) {
    const idField = def.idField ?? 'id';
    const usesObjectIdId = def.usesObjectIdId ?? true;
    const objectIdFields = new Set(def.objectIdFields ?? []);
    if (usesObjectIdId) objectIdFields.add(idField);

    out[model] = {
      model: String(model),
      collection: def.collection,
      idField,
      objectIdFields,
      relations: def.relations,
    };
  }

  return out;
}

export const modelMetaMap = defineModelRegistry({
  user: { collection: 'User' },
  role: { collection: 'Role' },
  docMarkdown: { collection: 'DocMarkdown' },
  notification: {
    collection: 'Notification',
    objectIdFields: ['userId', 'matchId'],
  },
  subscription: { collection: 'Subscription', objectIdFields: ['userId'] },
  fileUpload: {
    collection: 'FileUpload',
    objectIdFields: ['userId', 'uploadedByUserId'],
  },
  configData: { collection: 'ConfigData' },
  company: { collection: 'Company' },
  companyRole: { collection: 'CompanyRole' },
  companyMember: { collection: 'CompanyMember' },
  project: { collection: 'Project' },
  projectRequest: { collection: 'ProjectRequest' },
  task: { collection: 'Task' },
  workPoint: { collection: 'WorkPoint' },
  restDay: { collection: 'RestDay' },
  // The order of a person's day in the worklog's Plan mode.
  dayPlan: { collection: 'DayPlan' },
  taskSchedule: { collection: 'TaskSchedule' },
  goalTally: { collection: 'GoalTally' },
  // Its id is `<userId>:<key>`, so the same win can't be saved twice.
  win: { collection: 'Win', usesObjectIdId: false },
  projectResult: { collection: 'ProjectResult' },
  plan: { collection: 'Plan' },
  projectPage: { collection: 'ProjectPage' },
  apiToken: { collection: 'ApiToken' },
  oauthClient: { collection: 'OAuthClient' },
  oauthCode: { collection: 'OAuthCode' },
  pointEntry: { collection: 'PointEntry' },
  badge: { collection: 'Badge' },
  userBadge: { collection: 'UserBadge' },
  jobOpening: { collection: 'JobOpening' },
  jobApplication: { collection: 'JobApplication' },
  hiringEmailTemplate: { collection: 'HiringEmailTemplate' },
  hiringEmail: { collection: 'HiringEmail' },
  hiringSkill: { collection: 'HiringSkill' },
  // A hiring lead's agents: their schedule, and each run with its results.
  hiringAgentSetup: { collection: 'HiringAgentSetup' },
  hiringAgentRun: { collection: 'HiringAgentRun' },
  meetProfile: { collection: 'MeetProfile' },
  meetBooking: { collection: 'MeetBooking' },
  onboarding: { collection: 'Onboarding' },
  onboardingTemplate: { collection: 'OnboardingTemplate' },
  course: { collection: 'Course' },
  courseProgress: { collection: 'CourseProgress' },
  // One row each time a course is emailed to someone, with its due date.
  courseSend: { collection: 'CourseSend' },
  agreement: { collection: 'Agreement' },
  agreementTemplate: { collection: 'AgreementTemplate' },
  agreementSettings: { collection: 'AgreementSettings' },
  savedSignature: { collection: 'SavedSignature' },
  agreementTemplateVersion: { collection: 'AgreementTemplateVersion' },
  importedDocument: { collection: 'ImportedDocument' },
  policyRollout: { collection: 'PolicyRollout' },
  letterRequest: { collection: 'LetterRequest' },
  // Boxes on a project's KPI tab, and their totals over the last 30 days.
  projectAddon: { collection: 'ProjectAddon' },
  addonReading: { collection: 'AddonReading' },
});

export type ModelName = keyof typeof modelMetaMap;
