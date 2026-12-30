#pragma once
#include <windows.h>
#include <cstddef>

// Private messages posted to the hidden control window. Keep all WM_APP values
// here so unrelated subsystems cannot accidentally collide.
inline constexpr UINT kTrayMessage=WM_APP+1;
inline constexpr UINT kRepairMessage=WM_APP+2;
inline constexpr UINT kVolumeMessage=WM_APP+3;      // wParam: 1 = up, 0 = down
inline constexpr UINT kDeviceMessage=WM_APP+4;      // default render device changed
inline constexpr UINT kMuteMessage=WM_APP+5;        // output became muted / zero
inline constexpr UINT kUpdateDoneMessage=WM_APP+6;  // lParam: updates::CheckResult*
inline constexpr UINT kBakeDoneMessage=WM_APP+7;    // wParam: bake generation
inline constexpr UINT kUpdateQuitMessage=WM_APP+8;  // updater handed over; quit app
inline constexpr UINT kUpdateClosedMessage=WM_APP+9; // update dialog window destroyed

constexpr bool privateMessagesUnique(){
    constexpr UINT ids[]={
        kTrayMessage,kRepairMessage,kVolumeMessage,kDeviceMessage,
        kMuteMessage,kUpdateDoneMessage,kBakeDoneMessage,kUpdateQuitMessage,
        kUpdateClosedMessage
    };
    for(std::size_t i=0;i<sizeof(ids)/sizeof(ids[0]);++i)
        for(std::size_t j=i+1;j<sizeof(ids)/sizeof(ids[0]);++j)
            if(ids[i]==ids[j])return false;
    return true;
}
static_assert(privateMessagesUnique(),"WM_APP private message ids must be unique");