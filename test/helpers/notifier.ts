// A notifier that keeps the notices it is given, for tests.
import type { NotificationTargetId } from "../../src/shared/ids";
import type { Notice, Notifier } from "../../src/shared/notice";

export function fakeNotifier(testAnswer = true) {
  const notices: Notice[] = [];
  const tested: NotificationTargetId[] = [];
  const notifier: Notifier = {
    send(sent) {
      notices.push(...sent);
      return Promise.resolve();
    },
    test(targetId) {
      tested.push(targetId);
      return Promise.resolve(testAnswer);
    },
  };
  return { notifier, notices, tested };
}
