import {
  assertClosedKeys,
  assertExactKeys,
  boundedTextValue,
  isRecord,
  nestedRecord,
  requiredIdentifier,
  requiredInteger,
  requiredString,
  type JsonRecord,
} from "./managed-staging-validation.ts";

export interface ProviderRequirement {
  readonly provider: string;
  /** Run projections call the same field `source`; both are accepted. */
  readonly source?: string;
  readonly moduleLocalName: string;
  readonly childAlias?: string;
  readonly version?: string;
}

export interface InstallPlanResponse {
  readonly installPlan: JsonRecord;
  readonly nextAction: string;
  readonly action?: JsonRecord;
  readonly links?: JsonRecord;
}

export function normalizeProviderRequirement(
  requirement: ProviderRequirement,
  index: number,
): ProviderRequirement {
  if (!isRecord(requirement))
    throw new Error(`provider requirement ${index + 1} was invalid`);
  const provider = boundedTextValue(
    typeof requirement.provider === "string"
      ? requirement.provider
      : requirement.source,
    `provider requirement ${index + 1}.provider`,
    512,
  );
  const moduleLocalName = boundedTextValue(
    requirement.moduleLocalName,
    `provider requirement ${index + 1}.moduleLocalName`,
    128,
  );
  const childAlias =
    requirement.childAlias === undefined
      ? undefined
      : boundedTextValue(
          requirement.childAlias,
          `provider requirement ${index + 1}.childAlias`,
          128,
        );
  const version =
    requirement.version === undefined
      ? undefined
      : boundedTextValue(
          requirement.version,
          `provider requirement ${index + 1}.version`,
          64,
        );
  return {
    provider,
    moduleLocalName,
    ...(childAlias ? { childAlias } : {}),
    ...(version ? { version } : {}),
  };
}

export function parseProviderRequirements(
  value: unknown,
): ProviderRequirement[] {
  if (!Array.isArray(value))
    throw new Error("configuration plan omitted provider requirements");
  return value.map((candidate, index) =>
    normalizeProviderRequirement(candidate as ProviderRequirement, index),
  );
}

export function parseInstallPlanResponse(
  value: JsonRecord,
  expectedPlanId?: string,
  expectedActionKind?: "choose_module" | "configure" | "reconcile",
): InstallPlanResponse {
  assertClosedKeys(
    value,
    ["installPlan", "nextAction", "links"],
    ["action"],
    "Takosumi install plan response",
  );
  const installPlan = nestedRecord(
    value.installPlan,
    "Takosumi install plan response.installPlan",
  );
  const planId = requiredIdentifier(
    typeof installPlan.id === "string" ? installPlan.id : undefined,
    "Takosumi install plan response.installPlan.id",
  );
  if (expectedPlanId !== undefined && planId !== expectedPlanId) {
    throw new Error("Takosumi install plan response id did not match dispatch");
  }
  const phase = requiredString(
    installPlan.phase,
    "Takosumi install plan response.installPlan.phase",
  );
  if (
    ![
      "syncing_source",
      "compiling_install",
      "analyzing_compatibility",
      "awaiting_module",
      "awaiting_configuration",
      "creating_capsule",
      "planning",
      "reviewable",
      "failed",
    ].includes(phase)
  ) {
    throw new Error("Takosumi install plan response phase was unsupported");
  }
  requiredInteger(
    installPlan.generation,
    "Takosumi install plan response.installPlan.generation",
  );
  const nextAction = requiredString(
    value.nextAction,
    "Takosumi install plan response.nextAction",
  );
  if (
    !["reconcile", "choose_module", "configure", "review_run", "none"].includes(
      nextAction,
    )
  ) {
    throw new Error(
      "Takosumi install plan response nextAction was unsupported",
    );
  }
  const action =
    value.action === undefined
      ? undefined
      : nestedRecord(value.action, "Takosumi install plan response.action");
  if (action) assertInstallPlanAction(action, planId);
  if (
    expectedActionKind !== undefined &&
    expectedActionKind !== "reconcile" &&
    nextAction === expectedActionKind &&
    (!action || action.kind !== expectedActionKind)
  ) {
    throw new Error(
      `Takosumi install plan ${expectedActionKind} response omitted its closed action projection`,
    );
  }
  const links = nestedRecord(
    value.links,
    "Takosumi install plan response.links",
  );
  assertClosedKeys(links, ["self"], ["reconcile", "run"], "install plan links");
  const self = requiredString(links.self, "install plan links.self");
  if (self !== `/api/v1/install-plans/${encodeURIComponent(planId)}`) {
    throw new Error("install plan links.self did not bind its InstallPlan");
  }
  if (links.reconcile !== undefined) {
    if (
      typeof links.reconcile !== "string" ||
      links.reconcile !== `${self}/reconcile`
    ) {
      throw new Error(
        "install plan links.reconcile did not bind its InstallPlan",
      );
    }
  }
  const planRunId =
    installPlan.planRunId === undefined
      ? undefined
      : requiredIdentifier(
          typeof installPlan.planRunId === "string"
            ? installPlan.planRunId
            : undefined,
          "Takosumi install plan response.installPlan.planRunId",
        );
  if (links.run !== undefined) {
    if (
      !planRunId ||
      links.run !== `/api/v1/runs/${encodeURIComponent(planRunId)}`
    ) {
      throw new Error("install plan links.run did not bind its PlanRun");
    }
  }
  if (nextAction === "review_run" && (!planRunId || links.run === undefined)) {
    throw new Error("reviewable install plan omitted its PlanRun link");
  }
  return {
    installPlan,
    nextAction,
    ...(action ? { action } : {}),
    links,
  };
}

function assertInstallPlanAction(action: JsonRecord, planId: string): void {
  const kind = requiredString(action.kind, "install plan action.kind");
  if (kind === "choose_module") {
    assertExactKeys(
      action,
      ["generation", "href", "id", "kind", "method", "modules"],
      "choose_module install action",
    );
    if (action.method !== "POST")
      throw new Error("choose_module install action method was not POST");
    requiredIdentifier(
      typeof action.id === "string" ? action.id : undefined,
      "choose_module install action.id",
    );
    requiredInteger(
      action.generation,
      "choose_module install action.generation",
    );
    if (
      action.href !==
      `/api/v1/install-plans/${encodeURIComponent(planId)}/actions`
    )
      throw new Error(
        "choose_module install action href did not bind its InstallPlan",
      );
    if (!Array.isArray(action.modules) || action.modules.length === 0)
      throw new Error("choose_module install action omitted module candidates");
    action.modules.forEach((candidate, index) =>
      assertInstallModuleCandidate(candidate, index),
    );
    return;
  }
  if (kind === "configure") {
    assertExactKeys(
      action,
      [
        "compatibilityReportId",
        "generation",
        "href",
        "id",
        "installConfigId",
        "kind",
        "method",
        "providerRequirements",
      ],
      "configure install action",
    );
    if (action.method !== "POST")
      throw new Error("configure install action method was not POST");
    requiredIdentifier(
      typeof action.id === "string" ? action.id : undefined,
      "configure install action.id",
    );
    requiredInteger(action.generation, "configure install action.generation");
    if (
      action.href !==
      `/api/v1/install-plans/${encodeURIComponent(planId)}/actions`
    )
      throw new Error(
        "configure install action href did not bind its InstallPlan",
      );
    requiredIdentifier(
      typeof action.installConfigId === "string"
        ? action.installConfigId
        : undefined,
      "configure install action.installConfigId",
    );
    requiredIdentifier(
      typeof action.compatibilityReportId === "string"
        ? action.compatibilityReportId
        : undefined,
      "configure install action.compatibilityReportId",
    );
    if (!Array.isArray(action.providerRequirements))
      throw new Error("configure install action omitted provider requirements");
    action.providerRequirements.forEach((candidate, index) => {
      const requirement = nestedRecord(
        candidate,
        `configure install action.providerRequirements[${index}]`,
      );
      assertClosedKeys(
        requirement,
        ["moduleLocalName", "provider"],
        ["childAlias"],
        `configure install action.providerRequirements[${index}]`,
      );
      normalizeProviderRequirement(
        requirement as unknown as ProviderRequirement,
        index,
      );
    });
    return;
  }
  throw new Error(`install plan returned unsupported action kind ${kind}`);
}

function assertInstallModuleCandidate(value: unknown, index: number): void {
  const module = nestedRecord(
    value,
    `choose_module install action.modules[${index}]`,
  );
  assertClosedKeys(
    module,
    ["path", "providerPackages", "rootProviderRequirements"],
    [],
    `choose_module install action.modules[${index}]`,
  );
  boundedTextValue(
    module.path,
    `choose_module install action.modules[${index}].path`,
    4_096,
  );
  if (!Array.isArray(module.providerPackages)) {
    throw new Error(
      `choose_module install action.modules[${index}].providerPackages was invalid`,
    );
  }
  module.providerPackages.forEach((candidate, packageIndex) => {
    const providerPackage = nestedRecord(
      candidate,
      `choose_module install action.modules[${index}].providerPackages[${packageIndex}]`,
    );
    assertClosedKeys(
      providerPackage,
      ["source"],
      ["version"],
      `choose_module install action.modules[${index}].providerPackages[${packageIndex}]`,
    );
    boundedTextValue(
      providerPackage.source,
      `choose_module install action.modules[${index}].providerPackages[${packageIndex}].source`,
      512,
    );
    if (providerPackage.version !== undefined) {
      boundedTextValue(
        providerPackage.version,
        `choose_module install action.modules[${index}].providerPackages[${packageIndex}].version`,
        64,
      );
    }
  });
  if (!Array.isArray(module.rootProviderRequirements)) {
    throw new Error(
      `choose_module install action.modules[${index}].rootProviderRequirements was invalid`,
    );
  }
  module.rootProviderRequirements.forEach((candidate, requirementIndex) => {
    const requirement = nestedRecord(
      candidate,
      `choose_module install action.modules[${index}].rootProviderRequirements[${requirementIndex}]`,
    );
    assertClosedKeys(
      requirement,
      ["moduleLocalName", "source"],
      ["childAlias", "version"],
      `choose_module install action.modules[${index}].rootProviderRequirements[${requirementIndex}]`,
    );
    boundedTextValue(
      requirement.source,
      `choose_module install action.modules[${index}].rootProviderRequirements[${requirementIndex}].source`,
      512,
    );
    boundedTextValue(
      requirement.moduleLocalName,
      `choose_module install action.modules[${index}].rootProviderRequirements[${requirementIndex}].moduleLocalName`,
      128,
    );
    if (requirement.childAlias !== undefined) {
      boundedTextValue(
        requirement.childAlias,
        `choose_module install action.modules[${index}].rootProviderRequirements[${requirementIndex}].childAlias`,
        128,
      );
    }
    if (requirement.version !== undefined) {
      boundedTextValue(
        requirement.version,
        `choose_module install action.modules[${index}].rootProviderRequirements[${requirementIndex}].version`,
        64,
      );
    }
  });
}
