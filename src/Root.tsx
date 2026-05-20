import "./index.css";
import { Composition } from "remotion";
import { KeynoteScene, keynoteSchema } from "./Composition";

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
    </>
  );
};
