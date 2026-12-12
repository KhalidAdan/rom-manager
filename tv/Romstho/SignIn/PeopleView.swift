import SwiftUI

/// Who's playing? A TV is everyone's, so it asks each time, even with one
/// person signed in: nobody should land in someone else's game.
struct PeopleView: View {
    @Environment(AppModel.self) private var model
    @FocusState private var focused: String?

    var body: some View {
        VStack(spacing: 64) {
            Wordmark()
            Text("Who's playing?").font(.romstho(84, .serif))
            HStack(spacing: 48) {
                ForEach(model.people) { person in
                    Button { model.choose(person) } label: {
                        Text(person.name).font(.romstho(36)).lineLimit(1).frame(minWidth: 220).padding(24)
                    }
                    .focused($focused, equals: person.id)
                    .contextMenu {
                        Button("Sign out of this TV", role: .destructive) { model.signOut(person) }
                    }
                }
                Button { model.isAdding = true } label: {
                    Text("Add someone").font(.romstho(36)).padding(24)
                }
            }
            Text("Hold a name to sign them out.").font(.romstho(26)).foregroundStyle(Color.quiet)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .onAppear { focused = model.lastPlayer ?? model.people.first?.id }
    }
}
