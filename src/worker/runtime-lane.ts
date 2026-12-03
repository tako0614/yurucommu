import {
  resolveRuntimeLane,
  type EnvVars,
  type RuntimeLane,
} from "@takosjp/yurucommu-core/server";

export type RuntimeLaneBinding = Pick<EnvVars, "YURUCOMMU_RUNTIME_LANE">;

/** Use the deployment's declared lane for bindings, queue batches, and schema. */
export function resolveYurucommuRuntimeLane(
  bindings: RuntimeLaneBinding,
): RuntimeLane {
  return resolveRuntimeLane(bindings.YURUCOMMU_RUNTIME_LANE);
}
