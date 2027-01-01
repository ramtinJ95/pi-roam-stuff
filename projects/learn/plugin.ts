import { plugin } from "@earendil-works/pi-roam/v1";
export const learn = plugin("ramtin.learn");
export const words = learn.messages({
	en: {
		tools: "Learn",
		toolsNote: "Extra tools for the lesson tutor. Sharing material still requires your approval.",
		hidden: "Tutors here and below cannot search shared history or inspect snapshots.",
		history: "Search selected answers and discussions",
		figure: "Inspect shared figures",
		lesson: "Learn session",
		folder: "Learning folder",
		choose: "Choose folder…",
		configure: "Choose learning folder",
		atlas: "Learn map",
		view: "Explore",
		read: "Read learning material",
		write: "Update learning material",
		toggle: "Switch learning mode",
	},
});
