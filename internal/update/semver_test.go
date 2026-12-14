package update

import "testing"

func TestParseSemverValid(t *testing.T) {
	cases := []struct {
		raw   string
		major uint64
		minor uint64
		patch uint64
		core  string
	}{
		{raw: "0.1.0", major: 0, minor: 1, patch: 0, core: "0.1.0"},
		{raw: "v0.1.2", major: 0, minor: 1, patch: 2, core: "0.1.2"},
		{raw: "V1.2.3", major: 1, minor: 2, patch: 3, core: "1.2.3"},
		{raw: "v0.1.0-alpha", major: 0, minor: 1, patch: 0, core: "0.1.0-alpha"},
		{raw: "0.1.0-dev.1", major: 0, minor: 1, patch: 0, core: "0.1.0-dev.1"},
		{raw: "v0.1.0-beta.6", major: 0, minor: 1, patch: 0, core: "0.1.0-beta.6"},
		{raw: "0.1.0-rc.14", major: 0, minor: 1, patch: 0, core: "0.1.0-rc.14"},
		{raw: "1.2.3-rc.1+build.42", major: 1, minor: 2, patch: 3, core: "1.2.3-rc.1"},
	}

	for _, tc := range cases {
		got, err := ParseSemver(tc.raw)
		if err != nil {
			t.Fatalf("ParseSemver(%q) error = %v", tc.raw, err)
		}
		if got.Major != tc.major || got.Minor != tc.minor || got.Patch != tc.patch {
			t.Fatalf("ParseSemver(%q) = %+v, want %d.%d.%d", tc.raw, got, tc.major, tc.minor, tc.patch)
		}
		if got.CoreVersion() != tc.core {
			t.Fatalf("ParseSemver(%q).CoreVersion() = %q, want %q", tc.raw, got.CoreVersion(), tc.core)
		}
	}
}

func TestParseSemverInvalid(t *testing.T) {
	invalid := []string{
		"",
		"v",
		"vv0.1.0",
		"1.2",
		"1.2.3.4",
		"01.2.3",
		"1.02.3",
		"1.2.03",
		"-1.2.3",
		"+1.2.3",
		"1.2.3-",
		"1.2.3+",
		"1.2.3-beta..1",
		"1.2.3-beta.01",
		"1.2.3-beta_1",
		"1.2.3+build..1",
		"dev",
		"v0.1.2 ",
		" 0.1.2",
	}

	for _, raw := range invalid {
		if got, err := ParseSemver(raw); err == nil {
			t.Fatalf("ParseSemver(%q) succeeded (%+v), want error", raw, got)
		}
	}
}

func TestSemverOrdering(t *testing.T) {
	ordered := []string{
		"0.1.0-alpha",
		"0.1.0-alpha.1",
		"0.1.0-beta.1",
		"0.1.0-beta.2",
		"0.1.0-beta.10",
		"0.1.0-dev.1",
		"0.1.0-dev.2",
		"0.1.0-rc.1",
		"0.1.0-rc.14",
		"0.1.0",
		"0.1.1-dev.1",
		"0.1.1",
		"v0.1.2",
		"0.2.0",
		"1.0.0",
	}

	for i := 0; i < len(ordered); i++ {
		for j := 0; j < len(ordered); j++ {
			cmp, err := CompareVersions(ordered[i], ordered[j])
			if err != nil {
				t.Fatalf("CompareVersions(%q, %q) error = %v", ordered[i], ordered[j], err)
			}
			want := 0
			if i < j {
				want = -1
			} else if i > j {
				want = 1
			}
			if cmp != want {
				t.Fatalf("CompareVersions(%q, %q) = %d, want %d", ordered[i], ordered[j], cmp, want)
			}
		}
	}

	// Build metadata does not affect precedence, and v prefix matches unprefixed.
	cmp, err := CompareVersions("v0.1.2+build.1", "0.1.2+build.99")
	if err != nil || cmp != 0 {
		t.Fatalf("CompareVersions with build metadata = %d, %v; want 0, nil", cmp, err)
	}

	if !IsNewer("v0.1.1", "0.1.1-dev.1") {
		t.Fatal("expected 0.1.1 to be newer than 0.1.1-dev.1")
	}
	if IsNewer("0.1.1-dev.1", "0.1.1") {
		t.Fatal("expected 0.1.1-dev.1 not to be newer than 0.1.1")
	}
	if IsNewer("invalid", "0.1.0") || IsNewer("0.1.0", "invalid") {
		t.Fatal("expected invalid version to return false for IsNewer")
	}
}
