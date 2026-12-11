# DSH compatibility policy

The `0.3.4` source declares `>=0.2.1-alpha.1 <0.3.0-0` for the DSH host. This admits the 0.2 release line from the existing baseline through the 0.2.3 Desktop prereleases; it excludes 0.3.0, including its prereleases. A supported range is not a claim that every build or desktop distribution was individually tested.

Host and peer declarations are both checked. DSH compares versions with `includePrerelease`; npm-style peer resolution does not include prereleases of a different patch unless that patch's prerelease line appears in the range. The DSH peer declarations therefore also admit the supported `0.2.2-*` and `0.2.3-*` prerelease lines explicitly. Cordis and Schemastery use their own versions, including the prerelease lines shipped in Desktop Beta `2.0.24-beta.2`.

The runtime matrix checks the lower bound (`0.2.1-alpha.1`, Linux), the current Linux Web baseline (`0.2.2-rc.5`) and the Windows Desktop core (`0.2.3-alpha.2`). It runs the project's tests, installs the built tarball with DSH's own CLI, and boots an isolated Web profile to verify the Client bundle and both plugin APIs. It does not touch a user's Desktop profile or require a model account. Extend the matrix when upstream changes the host APIs the plugin uses; keep the range when a new release passes the same checks.
