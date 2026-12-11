import { memberLang } from "@/features/member/language";
import { MessageCard } from "../_components/club-chrome";

// A report or page under the club link that isn't there (or isn't theirs).
export default async function MemberNotFound() {
  const { t } = await memberLang();
  return <MessageCard title={t.notFoundTitle} text={t.notFoundText} />;
}
