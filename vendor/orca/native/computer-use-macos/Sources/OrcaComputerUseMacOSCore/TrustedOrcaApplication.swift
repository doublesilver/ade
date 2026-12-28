/// Electron apps of this family: they need manual accessibility mode.
public enum TrustedOrcaApplication {
    public static func isTrusted(bundleId: String) -> Bool {
        bundleId == "kr.ingstory.ade" ||
            bundleId == "com.stablyai.orca" ||
            bundleId == "com.stablyai.orca.dev" ||
            bundleId.hasPrefix("com.stablyai.orca.dev.") ||
            bundleId == "com.github.Electron"
    }
}

/// ADE: a helper signed by a team accepts only peers of that team; an ad-hoc helper has no team.
public enum AgentPeerSigningPolicy {
    public static func requiredPeerTeamIdentifier(helperTeamIdentifier: String?) -> String? {
        guard let helperTeamIdentifier, !helperTeamIdentifier.isEmpty else {
            return nil
        }
        return helperTeamIdentifier
    }
}
