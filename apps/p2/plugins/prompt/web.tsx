// The prompt plugin's web facet: expands templates and skills on send and documents their syntax beside the chat.
import { defineFacet } from "@p2/app/v1";
import { Slots, useCanWrite, useRoute } from "@p2/app/v1/web";
import { promptComposer } from "./composer.ts";

function PromptReference() {
	const { session, page } = useRoute();
	const writable = useCanWrite(session);
	if (!session || page !== undefined || !writable) return null;
	return (
		<section aria-label="聊天输入">
			<h3 className="workspace-section">聊天输入</h3>
			<dl className="command-reference-syntax">
				<dt>
					<code>/模板名 参数</code>
				</dt>
				<dd>发送时展开会话中已安装的提示词模板。</dd>
				<dt>
					<code>/skill:名称 参数</code>
				</dt>
				<dd>调用会话中已安装的技能，可以在名称后附加任务说明。</dd>
			</dl>
		</section>
	);
}

export default defineFacet((host, self) => {
	promptComposer.setup(host, self);
	self.contribute(Slots, { "command-reference:prompt": PromptReference });
});
