import type { Env } from "@takosjp/yurucommu-core/server";

export type YurucommuRuntimeEnv = Omit<Env, "APP_URL"> & {
  readonly APP_URL?: string;
};
