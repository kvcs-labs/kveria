export type {
  CompleteOnboardingDiskInput,
  CompleteOnboardingDiskResult,
  CredentialAuthScheme,
  CredentialMetadata,
  ProfileKeybindingsDocument,
  RelocateVaultSourceResult,
} from "@kveria/host-services";

/** Runtime GPU feature status summary returned by `kveria:app:getGpuStatus`. */
export interface GpuStatusSummary {
  readonly hardwareAccelerationEnabled: boolean;
  readonly compositing: string;
  readonly webgl: string;
  readonly videoDecode: string;
  readonly vulkan: string;
  readonly platform: NodeJS.Platform;
  readonly switchesApplied: readonly string[];
}
