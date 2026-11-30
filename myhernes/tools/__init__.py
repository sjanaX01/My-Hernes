from myhernes.tools.files import *
from myhernes.tools.memory import *
from myhernes.tools.git_tools import *
from myhernes.tools.web import *
from myhernes.tools.terminal import *
from myhernes.tools.plan import *
from myhernes.tools.artifacts import *
from myhernes.tools.delegation import *
from myhernes.tools.history import *
from myhernes.tools.browser import BrowserTool
from myhernes.tools.clarify import ClarifyTool
from myhernes.tools.desktop import ComputerUseTool
from myhernes.tools.kanban import BoardTool
from myhernes.tools.processes import ExecuteCodeTool, ProcessTool
from myhernes.tools.projects import ProjectTool
from myhernes.tools.skills import SkillManageTool, SkillViewTool, SkillsListTool
from myhernes.tools.schedule import ScheduleTool
from myhernes.tools.services import DiscordTool, HomeAssistantTool
from myhernes.tools.media import ImageGenerateTool, TextToSpeechTool, TranscribeTool, VisionAnalyzeTool
from myhernes.tools.utils.registry import registry


for tool, name in (
    (WebSearchTool(), "web_search"), (WebFetchTool(), "web_extract"),
    (EditFileTool(), "patch"), (PlanTool(), "todo"), (DelegateTasksTool(), "delegate_task"),
):
    registry.register(tool.model_copy(update={"name": name}))
