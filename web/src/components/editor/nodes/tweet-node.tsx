import { useEffect, useRef, useState } from "react";
import type { JSX } from "react";

import {
  $getDocument,
  type DOMExportOutput,
  type EditorConfig,
  type ElementFormatType,
  type LexicalEditor,
  type LexicalNode,
  type NodeKey,
  type Spread,
} from "lexical";

import { BlockWithAlignableContents } from "@lexical/react/LexicalBlockWithAlignableContents";
import {
  DecoratorBlockNode,
  type SerializedDecoratorBlockNode,
} from "@lexical/react/LexicalDecoratorBlockNode";
import { Loader2 } from "lucide-react";

const WIDGET_SCRIPT_URL = "https://platform.twitter.com/widgets.js";

type TwitterWindow = Window & {
  twttr?: {
    widgets: {
      createTweet: (
        tweetID: string,
        container: HTMLElement | null,
      ) => Promise<unknown>;
    };
  };
};

type TweetComponentProps = Readonly<{
  className: Readonly<{
    base: string;
    focus: string;
  }>;
  format: ElementFormatType | null;
  nodeKey: NodeKey;
  onError?: (error: string) => void;
  onLoad?: () => void;
  tweetID: string;
}>;

let widgetScript: Promise<NonNullable<TwitterWindow["twttr"]>> | undefined;

function loadWidgets(doc: Document) {
  const widgets = (window as TwitterWindow).twttr;
  if (widgets?.widgets) return Promise.resolve(widgets);
  return widgetScript ??= new Promise<NonNullable<TwitterWindow["twttr"]>>((resolve, reject) => {
    const script = doc.createElement("script");
    script.src = WIDGET_SCRIPT_URL;
    script.async = true;
    script.onload = () => {
      const loaded = (window as TwitterWindow).twttr;
      if (loaded?.widgets) resolve(loaded);
      else reject(new Error("Tweet widgets are unavailable"));
    };
    script.onerror = () => reject(new Error("Tweet widgets could not load"));
    doc.body.appendChild(script);
  }).catch((error: unknown) => {
    widgetScript = undefined;
    throw error;
  });
}

function TweetComponent({
  className,
  format,
  nodeKey,
  onError,
  onLoad,
  tweetID,
}: TweetComponentProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [isTweetLoading, setIsTweetLoading] = useState(true);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const mount = container.ownerDocument.createElement("div");
    container.appendChild(mount);
    let active = true;

    loadWidgets(container.ownerDocument)
      .then((twitter) => active ? twitter.widgets.createTweet(tweetID, mount) : undefined)
      .then(() => {
        if (active) {
          setIsTweetLoading(false);
          onLoad?.();
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setIsTweetLoading(false);
          onError?.(String(error));
        }
      });
    return () => {
      active = false;
      mount.remove();
    };
  }, [onError, onLoad, tweetID]);

  return (
    <BlockWithAlignableContents
      className={className}
      format={format}
      nodeKey={nodeKey}
    >
      {isTweetLoading ? (
        <div className="flex h-32 w-full max-w-xl items-center justify-center rounded-md border bg-muted">
          <Loader2 className="size-5 animate-spin text-muted-foreground" />
        </div>
      ) : null}
      <div
        ref={containerRef}
        className="inline-block w-full max-w-xl align-top"
      />
    </BlockWithAlignableContents>
  );
}

export type SerializedTweetNode = Spread<
  {
    id: string;
  },
  SerializedDecoratorBlockNode
>;

export class TweetNode extends DecoratorBlockNode {
  __id: string;

  $config() {
    return this.config("tweet", { extends: DecoratorBlockNode });
  }

  static clone(node: TweetNode): TweetNode {
    return new TweetNode(node.__id, node.__format, node.__key);
  }

  static importJSON(serializedNode: SerializedTweetNode): TweetNode {
    return $createTweetNode(serializedNode.id).updateFromJSON(serializedNode);
  }

  exportJSON(): SerializedTweetNode {
    return {
      ...super.exportJSON(),
      id: this.getId(),
    };
  }

  exportDOM(): DOMExportOutput {
    const element = $getDocument().createElement("div");
    element.setAttribute("data-lexical-tweet-id", this.__id);
    const text = $getDocument().createTextNode(this.getTextContent());
    element.append(text);
    return { element };
  }

  constructor(id: string, format?: ElementFormatType, key?: NodeKey) {
    super(format, key);
    this.__id = id;
  }

  getId(): string {
    return this.getLatest().__id;
  }

  getTextContent(): string {
    return `https://x.com/i/web/status/${this.__id}`;
  }

  decorate(_editor: LexicalEditor, config: EditorConfig): JSX.Element {
    const embedBlockTheme = config.theme.embedBlock || {};
    const className = {
      base: embedBlockTheme.base || "",
      focus: embedBlockTheme.focus || "",
    };
    return (
      <TweetComponent
        key={this.__id}
        className={className}
        format={this.__format}
        nodeKey={this.getKey()}
        tweetID={this.__id}
      />
    );
  }
}

export function $createTweetNode(tweetID: string): TweetNode {
  return new TweetNode(tweetID);
}

export function $isTweetNode(
  node: TweetNode | LexicalNode | null | undefined,
): node is TweetNode {
  return node instanceof TweetNode;
}
