import "./index.css";
import { Composition } from "remotion";
import { KeynoteScene, keynoteSchema } from "./Composition";
import { AIBoxScene, aiBoxSchema } from "./BoxComposition";
import {
  RocketScene,
  rocketSchema,
  ROCKET_LOOP_FRAMES,
} from "./RocketComposition";
import {
  BrownfieldScene,
  brownfieldSchema,
  BROWNFIELD_LOOP_FRAMES,
} from "./BrownfieldComposition";

export const RemotionRoot: React.FC = () => {
  return (
    <>
      <Composition
        id="Keynote"
        component={KeynoteScene}
        durationInFrames={600}
        fps={60}
        width={1920}
        height={1080}
        schema={keynoteSchema}
        defaultProps={{
          scaleFactor: 0.88,
          consolidateSpacingMultiplier: 1.1,
          prismSliceCount: 16,
          prismSliceOpacity: 1,
        }}
      />
      <Composition
        id="AIBox"
        component={AIBoxScene}
        durationInFrames={390}
        fps={60}
        width={1920}
        height={1080}
        schema={aiBoxSchema}
        defaultProps={{}}
      />
      <Composition
        id="Rocket"
        component={RocketScene}
        durationInFrames={ROCKET_LOOP_FRAMES}
        fps={60}
        width={1920}
        height={1080}
        schema={rocketSchema}
        defaultProps={{ cameraMode: "isometric" as const }}
      />
      <Composition
        id="Brownfield"
        component={BrownfieldScene}
        durationInFrames={BROWNFIELD_LOOP_FRAMES}
        fps={60}
        width={1920}
        height={1080}
        schema={brownfieldSchema}
        defaultProps={{}}
      />
    </>
  );
};
