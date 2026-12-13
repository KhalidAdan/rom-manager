import SwiftUI

/// Turns every way of moving about into steps: a controller's pad or stick, a
/// swipe on the remote, the arrows on its ring, and holding any of them down.
///
/// tvOS moves its focus for all of those, to whatever it finds nearest. So it
/// is given one thing to focus on, with one thing on each side of it. When the
/// focus goes to a side, that's the step, and it's put straight back.
struct StepCatcher: UIViewRepresentable {
    /// What to tell someone who can't see the screen.
    let label: String
    /// Which shelf and which game, for tests.
    let place: String
    let onStep: (Couch.Step) -> Void
    let onSelect: () -> Void

    func makeUIView(context: Context) -> Catcher { Catcher() }

    func updateUIView(_ view: Catcher, context: Context) {
        view.onStep = onStep
        view.onSelect = onSelect
        view.centre.accessibilityLabel = label
        view.centre.accessibilityIdentifier = place
    }

    final class Catcher: UIView {
        var onStep: (Couch.Step) -> Void = { _ in }
        var onSelect: () -> Void = {}

        let centre = Spot()
        private let sides: [Couch.Step: Spot] = [.up: Spot(), .down: Spot(), .left: Spot(), .right: Spot()]

        override init(frame: CGRect) {
            super.init(frame: frame)
            for side in sides.values { addSubview(side) }
            addSubview(centre)
            centre.isAccessibilityElement = true
            centre.accessibilityTraits = .button
            let press = UITapGestureRecognizer(target: self, action: #selector(pressed))
            press.allowedPressTypes = [UIPress.PressType.select.rawValue as NSNumber]
            centre.addGestureRecognizer(press)
        }

        @available(*, unavailable)
        required init?(coder: NSCoder) { fatalError("made in code") }

        override func layoutSubviews() {
            super.layoutSubviews()
            let size = CGSize(width: bounds.width / 3, height: bounds.height / 3)
            centre.frame = CGRect(origin: CGPoint(x: size.width, y: size.height), size: size)
            sides[.up]?.frame = centre.frame.offsetBy(dx: 0, dy: -size.height)
            sides[.down]?.frame = centre.frame.offsetBy(dx: 0, dy: size.height)
            sides[.left]?.frame = centre.frame.offsetBy(dx: -size.width, dy: 0)
            sides[.right]?.frame = centre.frame.offsetBy(dx: size.width, dy: 0)
        }

        override var preferredFocusEnvironments: [UIFocusEnvironment] { [centre] }

        override func didUpdateFocus(in context: UIFocusUpdateContext, with coordinator: UIFocusAnimationCoordinator) {
            super.didUpdateFocus(in: context, with: coordinator)
            guard let step = sides.first(where: { $0.value === context.nextFocusedItem })?.key else { return }
            onStep(step)
            // Once this move is over: the focus can't be moved while it's moving
            DispatchQueue.main.async { self.setNeedsFocusUpdate() }
        }

        override func soundIdentifierForFocusUpdate(in context: UIFocusUpdateContext) -> UIFocusSoundIdentifier? {
            // One click for each step, not another for the way back
            context.nextFocusedItem === centre ? UIFocusSoundIdentifier.none : nil
        }

        @objc private func pressed() { onSelect() }
    }

    final class Spot: UIView {
        override var canBecomeFocused: Bool { true }
    }
}
