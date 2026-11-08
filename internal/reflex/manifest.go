package reflex

import "strings"

// ManifestResolutionHint is included in formatted diagnostics when an install failure
// is caused by an unresolvable package or version specification in the manifest.
const ManifestResolutionHint = "The dependency install failed because a requested package version does not exist or cannot be resolved. Fix the dependency spec in the manifest (e.g. package.json) to a version that exists; do not invent version numbers."

var manifestEnvMarkers = []string{
	"ECONNRESET",
	"ETIMEDOUT",
	"ENOTFOUND",
	"EAI_AGAIN",
	"E401",
	"E403",
	"ELIFECYCLE",
	"ERR_PNPM_EXECUTOR_LIFECYCLE_SCRIPT_FAILED",
	"ENOENT",
	"ENOSPC",
}

var manifestResolutionMarkers = []string{
	// npm
	"code ETARGET",
	"notarget No matching version found",
	"code ERESOLVE",
	"code EINVALIDTAGNAME",
	"code EINVALIDPACKAGENAME",
	"code EJSONPARSE",
	// pnpm
	"ERR_PNPM_NO_MATCHING_VERSION",
	"ERR_PNPM_FETCH_404",
	"ERR_PNPM_PEER_DEP_ISSUES",
	"ERR_PNPM_JSON_PARSE",
}

var yarnResolutionMarkers = []string{
	"couldn't find any versions for",
	"couldn't find package",
	"no candidates found",
}

// isManifestResolutionFailure reports whether raw output from a dependency install
// indicates that a requested dependency spec cannot be resolved (or the manifest is malformed),
// which can be repaired by editing the manifest. It returns false for environment failures
// (network, auth, disk, lifecycle scripts, or path length). If both environment and resolution
// markers appear, it conservatively returns false.
func isManifestResolutionFailure(output string) bool {
	if output == "" {
		return false
	}
	// Prefer false when any environmental marker is present (be conservative).
	for _, marker := range manifestEnvMarkers {
		if strings.Contains(output, marker) {
			return false
		}
	}

	for _, marker := range manifestResolutionMarkers {
		if strings.Contains(output, marker) {
			return true
		}
	}

	// npm E404 combined with registry lookup failure indicators
	if strings.Contains(output, "code E404") &&
		(strings.Contains(output, "is not in this registry") || strings.Contains(output, "404 Not Found - GET")) {
		return true
	}

	lower := strings.ToLower(output)
	for _, marker := range yarnResolutionMarkers {
		if strings.Contains(lower, marker) {
			return true
		}
	}

	return false
}
