/**
 * The BizSuits face, wherever the AI Assistant appears: the same one the Support Center uses, so the
 * two read as one support. `talking` moves its mouth while an answer is on its way.
 */
import BizFaceLogo from "@/components/BizFaceLogo";

export default function AIMark({ size = 20, talking = false, className = "" }) {
  return (
    <span className={`inline-flex shrink-0 ${className}`} aria-hidden="true">
      <BizFaceLogo size={size} isTalking={talking} />
    </span>
  );
}
