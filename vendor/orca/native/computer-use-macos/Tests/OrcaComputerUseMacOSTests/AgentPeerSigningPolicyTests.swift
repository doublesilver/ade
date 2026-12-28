@testable import OrcaComputerUseMacOSCore
import XCTest

final class AgentPeerSigningPolicyTests: XCTestCase {
    func testTeamSignedHelperRequiresItsOwnTeam() {
        XCTAssertEqual(AgentPeerSigningPolicy.requiredPeerTeamIdentifier(helperTeamIdentifier: "6CX3WHS9HZ"), "6CX3WHS9HZ")
    }

    func testAdHocHelperHasNoTeamToRequire() {
        XCTAssertNil(AgentPeerSigningPolicy.requiredPeerTeamIdentifier(helperTeamIdentifier: nil))
        XCTAssertNil(AgentPeerSigningPolicy.requiredPeerTeamIdentifier(helperTeamIdentifier: ""))
    }

    func testPersistentHelperKeepsAcceptingAfterAllConnectionsClose() {
        var ownership = AgentSessionOwnership(persistent: true)
        let first = AgentSessionConnectionID(rawValue: 1)
        XCTAssertEqual(ownership.registerConnection(first, authenticated: true), .claimed)
        XCTAssertFalse(ownership.disconnect(first))
        XCTAssertEqual(ownership.registerConnection(AgentSessionConnectionID(rawValue: 2), authenticated: true), .retained)
    }
}
