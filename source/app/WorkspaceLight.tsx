import { memo } from "react";

// CSS draws the light on this layer. Only the stars need individual positions.
export const WorkspaceLight = memo(function WorkspaceLight() {
  return <div className="workspaceLight" aria-hidden="true">
    <svg viewBox="0 0 1200 302" preserveAspectRatio="none" fill="none" focusable="false">
      <g fill="var(--appearance-edge)">
        {[[178,101],[272,44],[314,155],[432,126],[512,183],[538,29],[635,52],[696,169],[823,56],[984,152],[1047,31],[1123,184]].map(([x, y], i) =>
          <circle key={x} cx={x} cy={y} r={i % 3 === 1 ? 1.15 : .78} opacity={i % 2 ? .93 : .6} />)}
      </g>
    </svg>
  </div>;
});
